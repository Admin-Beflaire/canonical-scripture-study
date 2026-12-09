"""Offline recovery checks (synthetic histories; no external or provider credentials)."""

import importlib
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
RECOVERY = ROOT / "infrastructure/github/recovery"
sys.path.insert(0, str(RECOVERY))
common = importlib.import_module("common")
history = importlib.import_module("history")
recovery = importlib.import_module("kit")
diagnostics = importlib.import_module("diagnostics")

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
                reviewed = history.refs(repo)["refs/heads/main"]
                git("commit", "--allow-empty", "-m", "minor followup")
                head = history.refs(repo)["refs/heads/main"]
                url = "https://api.github.com/repos/owner/repo/issues/184"
                comments = [
                    {
                        "id": 1,
                        "issue_url": url,
                        "user": {"login": "owner"},
                        "body": "**ChatGPT — Review** · #184 · `" + "a" * 40 + "`",
                    },
                    {
                        "id": 2,
                        "issue_url": url,
                        "user": {"login": "owner"},
                        "body": f"**Claude — Re-review** · #184 · `{reviewed[:8]}`",
                    },
                    {
                        "id": 3,
                        "issue_url": url,
                        "user": {"login": "bot"},
                        "body": f"**Claude — Review** · #184 · `{head}`",
                    },
                ]
                with patch.object(history, "api", return_value={"sha": reviewed}):
                    history.retain_comment_heads(
                        "owner/repo",
                        "token",
                        repo,
                        comments,
                        "owner",
                        {"184": head},
                        {},
                    )
                expected = history.refs(repo)
                self.assertEqual(expected["refs/recovery/comment/184"], reviewed)
                self.assertEqual(expected["refs/heads/main"], head)
                self.assertEqual(
                    [
                        ref
                        for ref in expected
                        if ref.startswith("refs/recovery/comment/")
                    ],
                    ["refs/recovery/comment/184"],
                )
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

    def test_subprocess_credentials_and_failure_record_are_scoped(self):
        with tempfile.TemporaryDirectory() as tmp:
            journal = Path(tmp) / "progress.json"
            values = {
                "RECOVERY_JOURNAL": str(journal),
                "CLOUDFLARE_API_TOKEN": "unexpected",
                "RECOVERY_HISTORY_TOKEN": "unexpected",
            }
            with patch.dict(os.environ, values):
                common.phase("d1_import")
                with patch.object(common.subprocess, "run") as child:
                    child.return_value.returncode = 4
                    child.return_value.stderr = b"unexpected secret"
                    with self.assertRaises(RuntimeError):
                        common.run(["git", "--version"])
                    self.assertNotIn(
                        "CLOUDFLARE_API_TOKEN", child.call_args.kwargs["env"]
                    )
                    self.assertNotIn(
                        "RECOVERY_HISTORY_TOKEN", child.call_args.kwargs["env"]
                    )
                self.assertEqual(
                    diagnostics.progress(journal),
                    {"phase": "d1_import", "exit_code": 4},
                )
                self.assertNotIn("unexpected", journal.read_text())
                with (
                    patch.dict(
                        os.environ,
                        {
                            "OPERATION": "restore",
                            "INSTANCE_SLOT": "candidate",
                            "SELECTED_SHA": "a" * 40,
                            "ATTEMPT_ID": "1-1",
                            "RECOVERY_OUTCOME": "failure",
                        },
                    ),
                    patch.object(diagnostics.transport, "retain_receipt") as retain,
                ):
                    diagnostics.retain(journal)
                    name, payload = retain.call_args.args
                    self.assertEqual(name, "recovery--1-1--receipt.json")
                    self.assertIn(b'"phase": "d1_import"', payload)
                    self.assertIn(b'"outcome": "failure"', payload)
                    self.assertNotIn(b"unexpected", payload)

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

    def test_legacy_reference_integrity_and_restore_isolation(self):
        spec = importlib.util.spec_from_file_location(
            "cloudflare_recovery", ROOT / "infrastructure/cloudflare/recovery.py"
        )
        cloudflare = importlib.util.module_from_spec(spec)
        saved_path = list(sys.path)
        try:
            spec.loader.exec_module(cloudflare)
        finally:
            sys.path[:] = saved_path
        artifact = {
            "object_key": "prepared/source/fixture.json",
            "byte_count": 3,
            "sha256": "a" * 64,
        }
        with patch.object(cloudflare, "query", side_effect=[[], [artifact]]) as query:
            basis = cloudflare.captured_basis({"family": "legacy"})
        self.assertIn("registered_locator AS object_key", query.call_args.args[1])
        stored = {
            "role": "serving",
            "key": artifact["object_key"],
            "bytes": artifact["byte_count"],
            "sha256": artifact["sha256"],
        }
        cloudflare.verify_referenced_objects(basis, [stored])
        for objects in ([], [{**stored, "bytes": 2}]):
            with self.assertRaisesRegex(RuntimeError, "Referenced object missing"):
                cloudflare.verify_referenced_objects(basis, objects)
        with patch.object(cloudflare, "query", side_effect=[[], [], [artifact]]):
            candidate = cloudflare.captured_basis({"family": "candidate"})
        cloudflare.verify_referenced_objects(candidate, [{**stored, "role": "inputs"}])
        with self.assertRaisesRegex(RuntimeError, "Referenced object missing"):
            cloudflare.verify_referenced_objects(candidate, [stored])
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
