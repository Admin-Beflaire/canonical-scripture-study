"""GH-04: static properties of the protected preparation workflow (no Actions run needed)."""

from pathlib import Path
import os
import re
import subprocess
import tempfile
import textwrap
import unittest

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = (ROOT / ".github/workflows/prepare.yml").read_text(encoding="utf-8")
JOB = "preparation"
SECRETS = (
    "PREPARATION_ACCESS_CLIENT_SECRET",
    "PREPARATION_CLOUDFLARE_TOKEN",
    "PREPARATION_R2_TOKEN",
)
VARIABLES = (
    "CONTROL_ORIGIN",
    "PREPARATION_ACCESS_CLIENT_ID",
    "CLOUDFLARE_ACCOUNT_ID",
    "D1_DATABASE_ID",
    "R2_BUCKET",
    "R2_INPUT_BUCKET",
    "R2_ACCESS_KEY_ID",
)


def job_block(name):
    match = re.search(rf"(?ms)^  {name}:\n(.*?)(?=^  [a-z]+:\n|\Z)", WORKFLOW)
    assert match, name
    return match.group(1)


class PrepareWorkflowTests(unittest.TestCase):
    def test_manual_dispatch_on_trusted_main_only(self):
        self.assertIn("workflow_dispatch:", WORKFLOW)
        for denied in (
            "pull_request",
            "push:",
            "schedule:",
            "workflow_run",
            "workflow_call",
            "repository_dispatch",
        ):
            self.assertNotIn(denied, WORKFLOW)
        self.assertIn("if: github.ref == 'refs/heads/main'", job_block(JOB))

    def test_job_input_never_reaches_environment_or_shell(self):
        # Step environments are printed in public logs; the runner reads the event file instead.
        self.assertNotRegex(WORKFLOW, r"inputs\.job|github\.event\.inputs|toJSON\(")
        # The only input expression is the run title: the job's SHA-256, never the job itself.
        self.assertEqual(
            re.findall(r"\$\{\{[^}]*inputs[^}]*\}\}", WORKFLOW),
            ["${{ inputs.dispatch_ref }}"],
        )
        self.assertIn("\nrun-name: Preparation ${{ inputs.dispatch_ref }}\n", WORKFLOW)
        self.assertNotIn("set -x", WORKFLOW)
        self.assertNotIn("ACTIONS_STEP_DEBUG", WORKFLOW)

    def test_least_privilege_and_separate_environment(self):
        self.assertRegex(WORKFLOW, r"(?m)^permissions:\n  contents: read\n")
        for denied in (
            "contents: write",
            "id-token:",
            "actions: write",
            "download-artifact",
            "actions/cache",
            "wrangler",
            "terraform",
            "DEPLOYMENT_",
            "PLATFORM_STATE",
        ):
            self.assertNotIn(denied, WORKFLOW)
        block = job_block(JOB)
        self.assertIn("environment: preparation-candidate", block)
        for secret in SECRETS:
            # Credentials are masked secrets.
            self.assertIn(f"{secret}: ${{{{ secrets.{secret} }}}}", block)
        for variable in VARIABLES:
            # Private instance settings are masked as environment secrets.
            self.assertIn(f"{variable}: ${{{{ secrets.{variable} }}}}", block)
        self.assertEqual(
            len(re.findall(r"\$\{\{\s*(?:secrets|vars)\.", block)),
            len(SECRETS) + len(VARIABLES),
        )

    def test_runner_output_is_published_as_records_and_nothing_is_kept_or_deleted(self):
        block = job_block(JOB)
        self.assertIn('cat "$status" >> "$GITHUB_STEP_SUMMARY"', block)
        # Raw/private diagnostics are captured and removed; Control receives the result.
        self.assertIn(' > "$RUNNER_TEMP/preparation-private.log" 2>&1', block)
        self.assertIn('rm -f "$RUNNER_TEMP/preparation-private.log"', block)
        for removed in (
            "--diagnostics",
            "upload-artifact",
            "retention-days",
            "preparation-diagnostics",
        ):
            self.assertNotIn(removed, WORKFLOW)

    def test_actions_pinned_and_credentials_not_persisted(self):
        uses = [line for line in WORKFLOW.splitlines() if "uses:" in line]
        self.assertTrue(uses)
        for line in uses:
            self.assertRegex(line, r"uses: [\w/-]+@[0-9a-f]{40}(?: |$)")
        self.assertEqual(
            WORKFLOW.count("persist-credentials: false"),
            WORKFLOW.count("actions/checkout@"),
        )
        self.assertEqual(WORKFLOW.count("python-version-file: .python-version"), 1)


def run_script(name):
    """The job's single `run: |` block, exactly as written in the workflow."""
    block = job_block(name)
    match = re.search(r"(?ms)^        run: \|\n(.*?)(?=^      - |\Z)", block)
    assert match, name
    return textwrap.dedent(match.group(1))


class FailurePathTests(unittest.TestCase):
    """Run each step script as GitHub does (bash -e -o pipefail) with a stand-in runner."""

    def run_step(self, name, exit_code, write_status=True):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            bin_dir, temp = root / "bin", root / "runner-temp"
            bin_dir.mkdir()
            temp.mkdir()
            summary = root / "summary.md"
            # Stand-in python3: writes the fixed status line, leaks text to stdout/stderr, then exits.
            fake = bin_dir / "python3"
            fake.write_text(
                textwrap.dedent(f"""\
                #!/bin/bash
                status=""
                while [[ $# -gt 0 ]]; do [[ "$1" == --status ]] && status="$2"; shift; done
                {'echo "Preparation unit finished: failed." > "$status"' if write_status else ""}
                if [[ -f "$status" ]]; then
                  echo '::error title=prepare building_output::{{"code":"stand_in"}}' >> "$status"
                fi
                echo 'private-marker-provider-text'
                exit {exit_code}
                """)
            )
            fake.chmod(0o755)
            marker = (
                root / "services/maintenance/data-preparation/active-scope-compatible"
            )
            marker.parent.mkdir(parents=True)
            marker.touch()
            script = root / "step.sh"
            script.write_text(run_script(name))
            env = {
                **os.environ,
                "PATH": f"{bin_dir}:{os.environ['PATH']}",
                "RUNNER_TEMP": str(temp),
                "GITHUB_STEP_SUMMARY": str(summary),
                "GITHUB_SHA": "a" * 40,
                "R2_BUCKET": "fixture-serving",
                "R2_INPUT_BUCKET": "fixture-inputs",
                "PREPARATION_CLOUDFLARE_TOKEN": "fixture-d1",
                "PREPARATION_R2_TOKEN": "fixture-r2",
            }
            completed = subprocess.run(
                ["bash", "--noprofile", "--norc", "-eo", "pipefail", str(script)],
                env=env,
                cwd=root,
                capture_output=True,
                text=True,
                timeout=30,
            )
            leftover = sorted(p.name for p in temp.iterdir())
            summary_text = summary.read_text() if summary.exists() else ""
            return completed, leftover, summary_text

    def test_failed_runner_still_publishes_its_records_and_status(self):
        completed, leftover, summary = self.run_step(JOB, 1)
        self.assertEqual(completed.returncode, 1)
        self.assertEqual(
            completed.stdout,
            "Trusted preparation commit "
            + "a" * 40
            + "\nPreparation unit finished: failed.\n"
            + '::error title=prepare building_output::{"code":"stand_in"}\n',
        )
        self.assertEqual(
            summary,
            "Preparation unit finished: failed.\n"
            '::error title=prepare building_output::{"code":"stand_in"}\n',
        )
        self.assertNotIn(
            "private-marker-provider-text", completed.stdout + completed.stderr
        )
        self.assertEqual(leftover, ["preparation-status.txt"])
