import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path

from css_shared import tool_log


def plan_item(address, actions, before=None, after=None, **extra):
    return {
        "address": address,
        "mode": "managed",
        "change": {
            "actions": actions,
            "before": before,
            "after": after,
            "after_unknown": {},
            "before_sensitive": {},
            "after_sensitive": {},
            **extra,
        },
    }


def native_plan(*items):
    return json.dumps(
        {"format_version": "1.2", "complete": True, "resource_changes": items}
    )


PLAN = native_plan(
    plan_item(
        "cloudflare_workers_kv_namespace.verified_word_cache",
        ["update"],
        {"id": "8071e577bb1a49ddb0aad5d3f230bc31", "title": "private-title"},
        {"id": "8071e577bb1a49ddb0aad5d3f230bc31", "title": "other-private-title"},
    ),
    plan_item(
        'cloudflare_d1_database.data["a b"]',
        ["delete", "create"],
        {"name": "x"},
        {"policy": {"sneaky": "private-value"}},
        after_unknown={"name": True},
    ),
    plan_item("cloudflare_dns_record.old", ["delete"], {"content": "203.0.113.9"}),
)

FAILURE = """╷
│ Error: failed to create Workers KV namespace
│
│   with cloudflare_workers_kv_namespace.verified_word_cache,
│   on main.tf line 12, in resource "cloudflare_workers_kv_namespace" "verified_word_cache":
╵
╷
│ Error: Authentication error 0123456789abcdef0123456789abcdef0123
╵
"""

WRANGLER = """✘ [ERROR] A request to the Cloudflare API (/accounts/0123456789abcdef0123456789abcdef/d1) failed.

  Authentication error [code: 10000]
"""


def run_tool(*args, text=""):
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "output.log"
        path.write_text(text)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            status = tool_log.main([*args, "--log", str(path)])
    lines = out.getvalue().splitlines()
    return status, lines


def parsed(line):
    return json.loads(line.split("::", 2)[2].replace("%25", "%"))


class PlanRecordTests(unittest.TestCase):
    def test_plan_gives_totals_and_each_resource_with_attribute_names(self):
        status, lines = run_tool(
            "terraform",
            "--tool",
            "platform",
            "--stage",
            "plan",
            "--id",
            "target=cloudflare",
            text=PLAN,
        )
        records = [parsed(line) for line in lines]
        self.assertEqual(status, 0)
        self.assertTrue(
            all(line.startswith("::notice title=platform plan::") for line in lines)
        )
        self.assertEqual(
            records[0]["counts"],
            {"add": 1, "change": 1, "destroy": 2, "import": 0, "resources": 3},
        )
        found = {
            (r["ids"]["resource"], r["ids"]["action"]): r["names"] for r in records[1:]
        }
        self.assertEqual(
            found,
            {
                ("cloudflare_workers_kv_namespace.verified_word_cache", "update"): [
                    "title"
                ],
                ("cloudflare_d1_database.data", "replace"): ["name", "policy"],
                ("cloudflare_dns_record.old", "destroy"): ["content"],
            },
        )

    def test_import_plan_reports_count_without_import_identity(self):
        plan = native_plan(
            plan_item(
                'github_repository.project["private-key"]',
                ["no-op"],
                importing={"id": "private-id"},
            ),
            plan_item(
                'github_actions_repository_permissions.project["application"]',
                ["update"],
                {"allowed_actions": "all", "enabled": True},
                {"allowed_actions": "selected", "enabled": True},
                importing={"id": "private-id"},
            ),
            plan_item(
                'github_actions_repository_permissions.project["design"]',
                ["update"],
                {
                    "allowed_actions_config": [
                        {
                            "github_owned_allowed": True,
                            "verified_allowed": True,
                            "patterns_allowed": ["hashicorp/setup-terraform@*"],
                        }
                    ]
                },
                {
                    "allowed_actions_config": [
                        {
                            "github_owned_allowed": True,
                            "verified_allowed": False,
                            "patterns_allowed": [
                                "hashicorp/setup-terraform@b9cd54a3c349d3f38e8881555d616ced269862dd"
                            ],
                        }
                    ]
                },
                importing={"id": "private-id"},
                after_sensitive={
                    "allowed_actions_config": [{"verified_allowed": True}]
                },
            ),
            plan_item(
                'github_repository.project["design"]',
                ["update"],
                {"archive_on_destroy": False},
                {"archive_on_destroy": True},
                importing={"id": "private-id"},
                after_sensitive={"archive_on_destroy": True},
            ),
            plan_item(
                'cloudflare_zero_trust_access_application.host["study"]',
                ["update"],
                {"domain": "private-domain"},
                {"domain": "new-private-domain"},
            ),
            plan_item(
                'cloudflare_zero_trust_access_application.host["control"]',
                ["update"],
                {},
                {},
                after_unknown={"id": True},
            ),
            plan_item('github_repository.project["study"]', ["no-op"]),
        )
        _, lines = run_tool(
            "terraform", "--tool", "platform", "--stage", "plan", text=plan
        )
        records = [parsed(line) for line in lines]
        self.assertEqual(
            records[0]["counts"],
            {"import": 4, "add": 0, "change": 5, "destroy": 0, "resources": 6},
        )
        resources = [
            r
            for r in records
            if r["code"] == "plan_resource" and "field" not in r["ids"]
        ]
        self.assertEqual(
            [r["ids"].get("role") for r in resources],
            [None, "application", "design", "design", "study", "control"],
        )
        self.assertEqual(resources[0]["ids"]["action"], "import")
        self.assertEqual(resources[1]["ids"]["action"], "update")
        self.assertEqual(resources[1]["ids"]["importing"], 1)
        self.assertEqual(resources[1]["names"], ["allowed_actions"])
        self.assertEqual(resources[2]["names"], ["allowed_actions_config"])
        self.assertEqual(resources[3]["names"], ["archive_on_destroy"])
        self.assertEqual(resources[5]["names"], ["id"])
        nested = next(
            r for r in records if r["code"] == "plan_resource" and "field" in r["ids"]
        )
        self.assertEqual(nested["names"], ["patterns_allowed", "verified_allowed"])
        settings = [r for r in records if r["code"] == "plan_setting"]
        self.assertEqual(len(settings), 2)
        self.assertEqual(settings[0]["message"], "allowed_actions: all -> selected")
        self.assertEqual(
            settings[1]["message"],
            "allowed_actions_config.patterns_allowed: wildcard -> pinned",
        )
        self.assertNotIn("private-", "\n".join(lines))

    def test_plan_summary_failure_blocks_apply(self):
        for plan, reason in (
            ("private-invalid-json", "invalid_json"),
            ("{}", "unsupported_version"),
            ('{"format_version":"2.0","resource_changes":[]}', "unsupported_version"),
            ('{"format_version":"1.2"}', "invalid_shape"),
            (
                native_plan(
                    plan_item('github_repository.project["design"]', ["private-action"])
                ),
                "unsupported_action",
            ),
            (
                native_plan(plan_item("private-address", ["update"])),
                "unsupported_address",
            ),
        ):
            status, lines = run_tool(
                "terraform", "--tool", "platform", "--stage", "summary", text=plan
            )
            self.assertEqual(status, 1)
            record = parsed(lines[0])
            self.assertEqual(record["code"], "summary_failed")
            self.assertEqual(record["ids"]["reason"], reason)
            self.assertNotIn("private-", "\n".join(lines))
            if reason == "unsupported_action":
                self.assertEqual(record["ids"]["role"], "design")

    def test_nested_policy_values_remain_private(self):
        for mask in (
            {"allowed_actions_config": True},
            {"allowed_actions_config": [{"patterns_allowed": True}]},
            {},
        ):
            plan = native_plan(
                plan_item(
                    'github_actions_repository_permissions.project["design"]',
                    ["update"],
                    {
                        "allowed_actions_config": [
                            {"patterns_allowed": ["private-rule"]}
                        ]
                    },
                    {
                        "allowed_actions_config": [
                            {"patterns_allowed": ["private-next"]}
                        ]
                    },
                    after_sensitive=mask,
                )
            )
            status, lines = run_tool(
                "terraform", "--tool", "platform", "--stage", "plan", text=plan
            )
            self.assertEqual(status, 0)
            self.assertNotIn("private-", "\n".join(lines))
            self.assertFalse(
                any(parsed(line)["code"] == "plan_setting" for line in lines)
            )

    def test_no_value_from_the_plan_reaches_the_output(self):
        _, lines = run_tool(
            "terraform", "--tool", "platform", "--stage", "plan", text=PLAN
        )
        output = "\n".join(lines)
        for private in (
            "private-title",
            "private-value",
            "8071e577",
            "203.0.113.9",
            "sneaky",
            "a b",
            "known after apply",
        ):
            self.assertNotIn(private, output)


class FailureRecordTests(unittest.TestCase):
    def test_terraform_failure_gives_kind_address_and_exit(self):
        _, lines = run_tool(
            "terraform",
            "--tool",
            "platform",
            "--stage",
            "apply",
            "--exit",
            "1",
            "--id",
            "run=5-1",
            text=FAILURE,
        )
        first, second = (parsed(line) for line in lines)
        self.assertTrue(lines[0].startswith("::error title=platform apply::"))
        self.assertEqual(first["code"], "terraform_failed")
        self.assertEqual(first["exit"], 1)
        self.assertEqual(first["message"], "The provider could not create a resource.")
        self.assertNotIn("Workers KV", lines[0])
        self.assertEqual(
            first["ids"]["resource"],
            "cloudflare_workers_kv_namespace.verified_word_cache",
        )
        self.assertEqual(
            second["message"], "The provider refused the credentials or the permission."
        )
        self.assertNotIn("0123456789abcdef", lines[1])

    def test_json_terraform_diagnostic_retains_only_safe_kind(self):
        event = {
            "type": "diagnostic",
            "diagnostic": {
                "severity": "error",
                "summary": "Error importing resource",
                "detail": "HTTP 403: private-value",
                "address": 'github_repository.project["private-key"]',
            },
        }
        _, lines = run_tool(
            "terraform",
            "--tool",
            "platform",
            "--stage",
            "plan",
            "--exit",
            "1",
            text=json.dumps(event),
        )
        record = parsed(lines[0])
        self.assertEqual(
            record["message"], "The provider refused the credentials or the permission."
        )
        self.assertEqual(record["ids"]["resource"], "github_repository.project")
        self.assertEqual(record["http"], 403)
        self.assertNotIn("private-value", lines[0])
        self.assertNotIn("private-key", lines[0])
        for status in (403, 404, 422):
            event["diagnostic"]["detail"] = (
                f"GET https://api.github.com/repos/private-org/private-repo: {status} private-value"
            )
            event["diagnostic"]["address"] = 'github_repository.project["design"]'
            _, lines = run_tool(
                "terraform",
                "--tool",
                "platform",
                "--stage",
                "plan",
                "--exit",
                "1",
                text=json.dumps(event),
            )
            record = parsed(lines[0])
            self.assertEqual(record["http"], status)
            self.assertEqual(record["ids"]["role"], "design")
            self.assertNotIn("private-", lines[0])
        event["diagnostic"] = {
            "severity": "error",
            "summary": "Invalid value for variable",
            "detail": "private-value",
            "snippet": {"context": 'variable "repositories"'},
        }
        _, lines = run_tool(
            "terraform",
            "--tool",
            "platform",
            "--stage",
            "plan",
            "--exit",
            "1",
            text=json.dumps(event),
        )
        self.assertEqual(parsed(lines[0])["ids"]["variable"], "repositories")
        self.assertNotIn("private-value", lines[0])
        for field in ("hostnames", "owner_email", "private_field"):
            event["diagnostic"]["snippet"]["context"] = f'variable "{field}"'
            _, lines = run_tool(
                "terraform",
                "--tool",
                "platform",
                "--stage",
                "plan",
                "--exit",
                "1",
                text=json.dumps(event),
            )
            self.assertEqual(
                parsed(lines[0]).get("ids", {}).get("variable"),
                None if field == "private_field" else field,
            )
            self.assertNotIn("private_", lines[0])
            self.assertNotIn("private-value", lines[0])

    def test_a_short_value_in_the_tool_summary_is_never_printed(self):
        for text in (
            "Error: invalid value secret123\n",
            "Error: could not create hunter2\n",
            "Error: something about hunter2\n",
        ):
            with self.subTest(text=text):
                _, lines = run_tool(
                    "terraform",
                    "--tool",
                    "platform",
                    "--stage",
                    "apply",
                    "--exit",
                    "1",
                    text=text,
                )
                self.assertEqual(len(lines), 1)
                self.assertNotIn("secret123", lines[0])
                self.assertNotIn("hunter2", lines[0])
        for text in ("", "Error: something about hunter2\n"):
            _, lines = run_tool(
                "terraform",
                "--tool",
                "platform",
                "--stage",
                "plan",
                "--exit",
                "1",
                text=text,
            )
            self.assertIn("Cause not determined", parsed(lines[0])["message"])
            self.assertNotIn("hunter2", lines[0])

    def test_wrangler_failure_keeps_the_provider_code_not_the_message(self):
        _, lines = run_tool(
            "wrangler",
            "--tool",
            "deploy",
            "--stage",
            "deploy",
            "--exit",
            "1",
            text=WRANGLER,
        )
        record = parsed(lines[0])
        self.assertEqual(record["provider_code"], 10000)
        self.assertNotIn("message", record)
        self.assertNotIn("0123456789abcdef", lines[0])

    def test_d1_migration_failure_keeps_safe_reason_and_migration_number(self):
        for detail, expected in (
            (
                "too many terms in compound SELECT",
                "D1 compound SELECT exceeds five terms.",
            ),
            (
                "no such table: private_table",
                "A required SQL table or view is missing.",
            ),
            ("unexpected private_detail", "D1 reported an unclassified SQLite error."),
        ):
            with self.subTest(detail=detail):
                text = (
                    "✘ [ERROR] Migration 0026_direct_indexes.sql failed.\n"
                    "✘ [ERROR] A request to the Cloudflare API failed.\n\n"
                    f"  {detail}: SQLITE_ERROR [code: 7500]\n"
                )
                _, lines = run_tool(
                    "wrangler",
                    "--tool",
                    "deploy",
                    "--stage",
                    "migrations",
                    "--exit",
                    "1",
                    text=text,
                )
                record = parsed(lines[-1])
                self.assertEqual(record["provider_code"], 7500)
                self.assertEqual(record["ids"]["migration"], "0026")
                self.assertEqual(record["message"], expected)
                self.assertNotIn("private_table", "\n".join(lines))
                self.assertNotIn("private_detail", "\n".join(lines))

    def test_the_summary_never_changes_the_exit_status(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            status = tool_log.main(
                [
                    "terraform",
                    "--tool",
                    "platform",
                    "--stage",
                    "init",
                    "--exit",
                    "1",
                    "--id",
                    "x",
                ],
            )
        self.assertEqual(status, 0)


if __name__ == "__main__":
    unittest.main()
