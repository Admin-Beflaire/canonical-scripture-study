"""Offline recovery checks (synthetic histories; no external or provider credentials)."""

import importlib
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
RECOVERY = ROOT / "infrastructure/github/recovery"
sys.path.insert(0, str(RECOVERY))
common = importlib.import_module("common")
history = importlib.import_module("history")
recovery = importlib.import_module("kit")

sys.path.remove(str(RECOVERY))


class RecoveryTests(unittest.TestCase):
    def test_two_restorable_histories_and_corruption_detection(self):
        with tempfile.TemporaryDirectory() as temp:
            base = Path(temp)
            kit = base / "kit"

            for role in ("application", "design"):
                repo = base / role
                repo.mkdir()
                dest = kit / "repositories" / role
                dest.mkdir(parents=True)

                def git(*args, repo=repo):
                    subprocess.run(
                        ["git", "-C", str(repo), *args],
                        check=True,
                        capture_output=True,
                        env={
                            **os.environ,
                            "GIT_AUTHOR_NAME": "Synthetic",
                            "GIT_AUTHOR_EMAIL": "fixture@example.invalid",
                            "GIT_COMMITTER_NAME": "Synthetic",
                            "GIT_COMMITTER_EMAIL": "fixture@example.invalid",
                        },
                    )

                git("init", "-b", "main")
                (repo / "fixture.txt").write_text(role)
                git("add", "fixture.txt")
                git("commit", "-m", "synthetic")
                git("tag", "retained")
                expected = history.refs(repo)
                bundle = dest / "history.bundle"
                git("bundle", "create", str(bundle), "--all")
                common.save(dest / "refs.json", expected)
                history.verify_bundle(bundle, expected)

            (kit / "database.sql").write_text("CREATE TABLE fixture(id);")
            common.save(
                kit / "inventory.json",
                {"format": "css-recovery/1", "files": recovery.files(kit)},
            )
            recovery.verify(kit)
            (kit / "database.sql").write_text("tampered")
            with self.assertRaises(RuntimeError):
                recovery.verify(kit)

    def test_privileged_copy_has_no_pr_trigger_or_artifact(self):
        workflow = (ROOT / ".github/workflows/recovery.yml").read_text()
        for forbidden in (
            "pull_request:",
            "pull_request_target:",
            "workflow_run:",
            "upload-artifact",
            "contents: write",
        ):
            self.assertNotIn(forbidden, workflow)
        self.assertIn("trusted_environment.py", workflow)
        self.assertIn('"$SELECTED_SHA" == "$GITHUB_SHA"', workflow)
        self.assertIn("RESTORE-ISOLATED", workflow)

    def test_unprotected_environment_refused(self):
        spec = importlib.util.spec_from_file_location(
            "trusted_environment", ROOT / "infrastructure/github/trusted_environment.py"
        )
        guard = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(guard)
        metadata = {
            "deployment_branch_policy": {
                "custom_branch_policies": True,
                "protected_branches": False,
            }
        }
        main = {
            "total_count": 1,
            "branch_policies": [{"name": "main", "type": "branch"}],
        }
        guard.verify(metadata, main)
        for bad in (
            {},
            {"deployment_branch_policy": {"custom_branch_policies": False}},
        ):
            with self.assertRaises(RuntimeError):
                guard.verify(bad, main)
        with self.assertRaises(RuntimeError):
            guard.verify(
                metadata,
                {
                    "total_count": 1,
                    "branch_policies": [{"name": "main", "type": "tag"}],
                },
            )

    def test_restore_refuses_original_bucket_even_with_new_database(self):
        spec = importlib.util.spec_from_file_location(
            "cloudflare_recovery", ROOT / "infrastructure/cloudflare/recovery.py"
        )
        cloudflare = importlib.util.module_from_spec(spec)
        saved_path = list(sys.path)
        try:
            spec.loader.exec_module(cloudflare)
        finally:
            sys.path[:] = saved_path
        source = {
            "account_id": "a" * 32,
            "database_id": "old",
            "family": "candidate",
            "buckets": {"serving": "old-serving", "inputs": "old-inputs"},
        }
        with self.assertRaisesRegex(RuntimeError, "not an isolated replacement"):
            cloudflare.validate_replacement({**source, "database_id": "new"}, source)
        cloudflare.validate_replacement(
            {
                **source,
                "database_id": "new",
                "buckets": {"serving": "new-serving", "inputs": "new-inputs"},
            },
            source,
        )
