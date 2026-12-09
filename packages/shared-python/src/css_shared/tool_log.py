"""Safe records for Terraform, Wrangler and other command output.

A command's own output stays in a private file on the runner. This module reads
that file and prints only error records (see `error_record`): a fixed message for
the kind of failure, the resource address and known role, the planned action and
the names of changed attributes and explicitly allowed setting transitions.
The tool's own wording is never printed. No private values, detail blocks,
plan output or state leave the runner.

Run as `python3 -m css_shared.tool_log <terraform|wrangler|none> --tool T --stage S
[--exit N] [--log FILE] [--id key=value ...]`. Failure reporting never hides the command's result.
An unusable successful-plan summary exits 1 to block apply.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Mapping, Sequence

from .error_record import MAX_VALUES, OwnMessage, annotation, error_record

MAX_FAILURES = 3

_BOX = " \t│╷╵"
_ADDRESS = re.compile(
    r"((?:module\.[A-Za-z0-9_-]+\.)*[a-z][a-z0-9_]*\.[A-Za-z0-9_-]+)(?:\[.*)?\Z"
)
_TERRAFORM_ERROR = re.compile(r"Error: (.+)\Z")
_TERRAFORM_WITH = re.compile(r"with (.+?),?\Z")
_WRANGLER_ERROR = re.compile(r"(?:✘|X) \[ERROR\] (.+)\Z")
_PROVIDER_CODE = re.compile(r"\[code: (\d+)\]")
_MIGRATION_ERROR = re.compile(r"Migration (\d{4})_[a-z0-9_]+\.sql failed\b")
# Only fixed classifications leave the runner, never SQL or provider detail.
_SQLITE_KINDS = (
    ("too many terms in compound select", "D1 compound SELECT exceeds five terms."),
    ("too many sql variables", "D1 SQL parameter limit exceeded."),
    ("no such table", "A required SQL table or view is missing."),
    ("no such column", "A required SQL column is missing."),
    ("already exists", "A SQL schema object already exists."),
    ("constraint failed", "A SQL constraint rejected the operation."),
    ("foreign key mismatch", "A SQL foreign key definition is incompatible."),
    ("syntax error", "D1 rejected SQL syntax."),
)
# Native Terraform JSON plan actions, including combined import and update.
_PLAN_ACTIONS = {
    ("no-op",): "no-op",
    ("create",): "create",
    ("update",): "update",
    ("delete",): "destroy",
    ("delete", "create"): "replace",
    ("create", "delete"): "replace",
    ("read",): "read",
}
_ATTRIBUTE_NAME = re.compile(r"[a-z][a-z0-9_]{0,63}\Z")
# Only declared, non-sensitive setting values may appear in public annotations.
_SAFE_SETTINGS = {
    "github_repository.project": {
        "visibility": ("public", "private"),
        "has_issues": (True, False),
        "allow_merge_commit": (True, False),
        "allow_squash_merge": (True, False),
        "allow_rebase_merge": (True, False),
        "allow_auto_merge": (True, False),
        "delete_branch_on_merge": (True, False),
        "archive_on_destroy": (True, False),
    },
    "github_actions_repository_permissions.project": {
        "enabled": (True, False),
        "allowed_actions": ("all", "local_only", "selected"),
    },
    "github_workflow_repository_permissions.project": {
        "default_workflow_permissions": ("read", "write"),
        "can_approve_pull_request_reviews": (True, False),
    },
    "cloudflare_zero_trust_access_policy.owner": {
        "decision": ("allow", "deny"),
    },
}
# The tool's summary line may hold a value, a short credential or private data, so
# it is only matched against these kinds. The record carries the fixed message of the
# first kind that matches. Unknown Terraform errors retain a fixed recovery hint.
_KINDS = (
    *(
        (
            re.compile(rf"(?:failed to|error) {verb}", re.IGNORECASE),
            f"The provider could not {verb} a resource.",
        )
        for verb in ("create", "update", "delete", "read")
    ),
    (re.compile(r"state lock", re.IGNORECASE), "The state lock could not be acquired."),
    (
        re.compile(
            r"unauthori[sz]ed|forbidden|authentication|permission|api token|\b40[13]\b",
            re.IGNORECASE,
        ),
        "The provider refused the credentials or the permission.",
    ),
    (
        re.compile(r"import.*not implemented|import.*not supported", re.IGNORECASE),
        "The provider does not support the requested import.",
    ),
    (
        re.compile(r"already exists|conflict", re.IGNORECASE),
        "A resource already exists or conflicts.",
    ),
    (
        re.compile(r"not found|does not exist|could not find", re.IGNORECASE),
        "A resource or file was not found.",
    ),
    (re.compile(r"time ?out|timed out", re.IGNORECASE), "The request timed out."),
    (
        re.compile(r"rate limit|too many requests", re.IGNORECASE),
        "The provider rate limit was reached.",
    ),
    (
        re.compile(r"could not resolve|cannot find module", re.IGNORECASE),
        "A module could not be resolved.",
    ),
    (
        re.compile(r"unexpected|syntax", re.IGNORECASE),
        "A source file has a syntax error.",
    ),
    (
        re.compile(r"invalid|unsupported|required|missing", re.IGNORECASE),
        "A value or setting was rejected.",
    ),
)


class ToolSummaryError(OwnMessage, Exception):
    """A fixed message for the kind of failure a tool reported (never its own text)."""


class PlanSummaryError(ToolSummaryError):
    """Fixed plan parser failure with safe resource context, never input text."""

    def __init__(self, reason: str, message: str):
        super().__init__(message)
        self.reason = reason
        self.resource_ids: dict[str, str] = {}


_COLOUR = re.compile(r"\x1b\[[0-9;]*m")


def _plain(text: str) -> str:
    """The tool's output without colour codes (some tools colour output sent to a file)."""
    return _COLOUR.sub("", text)


def _kind(summary: str) -> str | None:
    """The fixed message for the kind of failure a tool summary describes, if known."""
    return next(
        (message for pattern, message in _KINDS if pattern.search(summary)), None
    )


# Fixed role keys from the two Terraform roots; never retain an arbitrary index.
_ROLE_KEYS = {
    "github_repository.project": ("application", "design"),
    "github_branch_default.main": ("application", "design"),
    "github_actions_repository_permissions.project": ("application", "design"),
    "github_workflow_repository_permissions.project": ("application", "design"),
    "github_branch_protection.main": ("application", "design"),
    "cloudflare_zero_trust_access_application.host": ("study", "control"),
}
_INPUT_NAMES = frozenset(
    (
        "owner",
        "repositories",
        "account_id",
        "instance",
        "hostnames",
        "owner_email",
        "study_owner_email",
        "job_service_token_id",
        "oauth_redirect_uris",
        "zone_id",
        "zone_name",
        "access_issuer",
        "deployment_service_token_id",
        "aid_kv_cache_enabled",
        "adopt_trial_database_id",
    )
)
_UNKNOWN_TERRAFORM = (
    "Cause not determined from safe diagnostics; check the provider error contract "
    "and protected target configuration before retrying."
)


def _resource_ids(token: str) -> dict[str, str]:
    token = token.strip()
    match = _ADDRESS.match(token)
    if not match:
        return {}
    address = match[1]
    result = {"resource": address}
    for role in _ROLE_KEYS.get(address, ()):
        if token == f'{address}["{role}"]':
            result["role"] = role
            break
    return result


def _http_status(summary: str) -> int | None:
    match = re.search(
        r"\b(?:HTTP(?: status)?|status(?: code)?)\s*[:=]?\s*([45]\d\d)\b"
        r"|\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+https?://\S+:\s*([45]\d\d)\b",
        summary,
        re.IGNORECASE,
    )
    return int(match[1] or match[2]) if match else None


def _input_variable(diagnostic: dict) -> str | None:
    snippet = diagnostic.get("snippet")
    if not isinstance(snippet, dict):
        return None
    context = snippet.get("context")
    if not isinstance(context, str):
        return None
    match = re.fullmatch(r'variable "([a-z_]+)"', context.strip())
    return match[1] if match and match[1] in _INPUT_NAMES else None


def _terraform_failures(text: str) -> list[dict]:
    """Each `Error:` summary with the resource address printed under it."""
    found: list[dict] = []
    lines_left = 0
    for raw in text.splitlines():
        line = raw.strip(_BOX)
        if line.startswith("{"):
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if isinstance(event, dict) and event.get("type") == "diagnostic":
                diagnostic = event.get("diagnostic")
                if (
                    isinstance(diagnostic, dict)
                    and diagnostic.get("severity") == "error"
                ):
                    summary = " ".join(
                        str(diagnostic.get(key) or "") for key in ("summary", "detail")
                    )
                    found.append(
                        {
                            "summary": summary,
                            "resource_ids": _resource_ids(
                                str(diagnostic.get("address") or "")
                            ),
                            "http_status": _http_status(summary),
                            "variable": _input_variable(diagnostic),
                        }
                    )
                    lines_left = 0
            continue
        if error := _TERRAFORM_ERROR.match(line):
            found.append(
                {
                    "summary": error[1],
                    "resource_ids": {},
                    "http_status": _http_status(error[1]),
                }
            )
            lines_left = 6
        elif found and lines_left:
            lines_left -= 1
            failure = found[-1]
            if (with_line := _TERRAFORM_WITH.match(line)) and not failure[
                "resource_ids"
            ]:
                failure["resource_ids"] = _resource_ids(with_line[1])
            if failure["http_status"] is None:
                failure["http_status"] = _http_status(line)
    return found


def _wrangler_failures(text: str) -> list[dict]:
    """Wrangler summaries, provider codes and fixed SQLite error classifications."""
    found: list[dict] = []
    lines_left = 0
    migration = None
    for raw in text.splitlines():
        line = raw.strip()
        if error := _WRANGLER_ERROR.match(line):
            if match := _MIGRATION_ERROR.match(error[1]):
                migration = match[1]
            found.append(
                {
                    "summary": error[1],
                    "address": None,
                    "provider_code": None,
                    "migration": migration,
                }
            )
            lines_left = 6
        elif found and lines_left:
            lines_left -= 1
        else:
            continue
        failure = found[-1]
        if failure["provider_code"] is None and (code := _PROVIDER_CODE.search(line)):
            failure["provider_code"] = int(code[1])
        if "SQLITE_" in line.upper():
            failure["sqlite_message"] = next(
                (
                    message
                    for phrase, message in _SQLITE_KINDS
                    if phrase in line.lower()
                ),
                "D1 reported an unclassified SQLite error.",
            )
    return found


_FAILURES = {"terraform": _terraform_failures, "wrangler": _wrangler_failures}


def _plan_object(value: object) -> dict:
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise PlanSummaryError(
            "invalid_shape", "Invalid plan object; check the saved-plan JSON contract."
        )
    return value


def _changed_names(change: dict) -> list[str]:
    before = _plan_object(change.get("before"))
    after = _plan_object(change.get("after"))
    unknown = change.get("after_unknown")
    if isinstance(unknown, bool):
        unknown = dict.fromkeys(before.keys() | after.keys(), unknown)
    unknown = _plan_object(unknown)
    return sorted(
        name
        for name in before.keys() | after.keys() | unknown.keys()
        if _ATTRIBUTE_NAME.fullmatch(name)
        and (before.get(name) != after.get(name) or unknown.get(name))
    )


def _masked(mask: object, name: str) -> bool:
    if isinstance(mask, bool):
        return mask
    return bool(_plan_object(mask).get(name))


def _safe_transition(change: dict, name: str, allowed: tuple) -> dict:
    if any(
        _masked(change.get(mask), name)
        for mask in ("before_sensitive", "after_sensitive", "after_unknown")
    ):
        return {}
    values = [_plan_object(change.get(side)).get(name) for side in ("before", "after")]
    if not all(
        any(type(value) is type(option) and value == option for option in allowed)
        for value in values
    ):
        return {}
    return {"before": str(values[0]).lower(), "after": str(values[1]).lower()}


# The sole nested policy block in the GitHub Actions resource is a singleton.
# Its list values are classified against the exact public project policy, never
# printed from the plan. Arbitrary map keys and collection elements stay private.
_ACTIONS_BLOCK = "allowed_actions_config"
_ACTIONS_FIELDS = ("github_owned_allowed", "verified_allowed", "patterns_allowed")
_ACTIONS_PATTERNS = {
    "wildcard": ["hashicorp/setup-terraform@*"],
    "pinned": ["hashicorp/setup-terraform@b9cd54a3c349d3f38e8881555d616ced269862dd"],
}


def _policy_block(value: object) -> dict:
    if value is None or value is False or value == []:
        return {}
    if isinstance(value, list) and len(value) == 1:
        return _plan_object(value[0])
    if isinstance(value, dict):
        return value
    raise PlanSummaryError(
        "invalid_policy_shape",
        "Unsupported Actions policy block; check provider schema.",
    )


def _actions_policy(change: dict) -> tuple[list[str], dict]:
    nested = {}
    for side in ("before", "after"):
        nested[side] = _policy_block(_plan_object(change.get(side)).get(_ACTIONS_BLOCK))
    for mask in ("before_sensitive", "after_sensitive", "after_unknown"):
        value = change.get(mask)
        block = (
            value
            if isinstance(value, bool)
            else _plan_object(value).get(_ACTIONS_BLOCK)
        )
        nested[mask] = block if isinstance(block, bool) else _policy_block(block)
    names = [name for name in _changed_names(nested) if name in _ACTIONS_FIELDS]
    transitions = {
        name: _safe_transition(nested, name, (True, False))
        for name in names
        if name != "patterns_allowed"
    }
    if "patterns_allowed" in names and not any(
        _masked(nested[mask], "patterns_allowed")
        for mask in ("before_sensitive", "after_sensitive", "after_unknown")
    ):
        classified = {}
        for side in ("before", "after"):
            value = nested[side].get("patterns_allowed")
            classified[side] = next(
                (
                    label
                    for label, pattern in _ACTIONS_PATTERNS.items()
                    if value == pattern
                ),
                None,
            )
        if all(classified.values()):
            transitions["patterns_allowed"] = classified
    return names, transitions


def _plan_resource(item: dict) -> dict | None:
    if not isinstance(item, dict):
        raise PlanSummaryError(
            "invalid_shape", "Invalid resource entry; check plan JSON."
        )
    address = item.get("address")
    resource_ids = _resource_ids(address) if isinstance(address, str) else {}
    if not resource_ids:
        raise PlanSummaryError(
            "unsupported_address", "Unsupported resource address; check plan JSON."
        )
    try:
        change = _plan_object(item.get("change"))
        actions = change.get("actions")
        if not isinstance(actions, list) or not all(
            isinstance(a, str) for a in actions
        ):
            raise PlanSummaryError(
                "invalid_shape", "Invalid action list; check saved-plan JSON."
            )
        action = _PLAN_ACTIONS.get(tuple(actions))
        if action is None:
            raise PlanSummaryError(
                "unsupported_action",
                "Unsupported Terraform action; check plan contract.",
            )
        importing = change.get("importing") is not None
        if action == "no-op" and not importing:
            return None
        names = _changed_names(change)
        settings = _SAFE_SETTINGS.get(resource_ids["resource"], {})
        transitions = {
            name: _safe_transition(change, name, settings[name])
            for name in names
            if name in settings
        }
        policy_names = []
        if (
            resource_ids["resource"] == "github_actions_repository_permissions.project"
            and _ACTIONS_BLOCK in names
        ):
            policy_names, policy_transitions = _actions_policy(change)
            transitions.update(
                {
                    f"{_ACTIONS_BLOCK}.{name}": transition
                    for name, transition in policy_transitions.items()
                }
            )
        return {
            **resource_ids,
            "action": "import" if action == "no-op" else action,
            "importing": importing,
            "names": names,
            "policy_names": policy_names,
            "transitions": transitions,
        }
    except PlanSummaryError as error:
        error.resource_ids = resource_ids
        raise


def plan_changes(text: str) -> tuple[dict, list[dict]]:
    """Read the native saved-plan JSON, never display import IDs or raw values."""
    try:
        plan = json.loads(text)
    except ValueError:
        raise PlanSummaryError(
            "invalid_json", "Saved plan is not valid JSON; check Terraform show output."
        ) from None
    if not isinstance(plan, dict):
        raise PlanSummaryError(
            "invalid_shape", "Invalid plan root; check saved-plan JSON."
        )
    if not str(plan.get("format_version", "")).startswith("1."):
        raise PlanSummaryError(
            "unsupported_version", "Unsupported plan format; check Terraform version."
        )
    if plan.get("errored") or plan.get("complete") is False:
        raise PlanSummaryError(
            "incomplete_plan", "Terraform plan is incomplete or errored; do not apply."
        )
    if not isinstance(plan.get("resource_changes"), list):
        raise PlanSummaryError(
            "invalid_shape", "Missing resource changes; check saved-plan JSON."
        )
    resources = [
        resource
        for item in plan["resource_changes"]
        if (resource := _plan_resource(item)) is not None
    ]
    counts = {
        "add": sum(r["action"] in ("create", "replace") for r in resources),
        "change": sum(r["action"] == "update" for r in resources),
        "destroy": sum(r["action"] in ("destroy", "replace") for r in resources),
        "import": sum(r["importing"] for r in resources),
        "resources": len(resources),
    }
    return counts, resources


def failure_records(
    parser: str,
    text: str,
    *,
    tool: str,
    stage: str,
    exit_code: int | None = None,
    ids: Mapping[str, str] | None = None,
) -> list[dict]:
    """Error records for a failed command: one for each `Error:`/`[ERROR]` summary."""
    code = "command_failed" if parser == "none" else f"{parser}_failed"
    failures = _FAILURES.get(parser, lambda _: [])(_plain(text))[:MAX_FAILURES]
    if not failures:
        return [
            error_record(
                ToolSummaryError(_UNKNOWN_TERRAFORM) if parser == "terraform" else None,
                tool=tool,
                stage=stage,
                code=code,
                ids=ids,
                exit_code=exit_code,
            )
        ]
    records = []
    for failure in failures:
        summary = _kind(failure["summary"])
        fields = {
            **(ids or {}),
            **failure.get("resource_ids", {}),
            **({"variable": failure["variable"]} if failure.get("variable") else {}),
        }
        if parser == "wrangler" and stage == "migrations":
            if migration := failure.get("migration"):
                fields["migration"] = migration
            if failure.get("provider_code") == 7500:
                summary = failure.get("sqlite_message") or summary
        if parser == "terraform":
            if failure.get("variable"):
                summary = (
                    "Protected Terraform input does not match the declared contract."
                )
            summary = summary or _UNKNOWN_TERRAFORM
        records.append(
            error_record(
                ToolSummaryError(summary) if summary else None,
                tool=tool,
                stage=stage,
                code=code,
                ids=fields,
                exit_code=exit_code,
                http_status=failure.get("http_status"),
                provider_code=failure.get("provider_code"),
            )
        )
    return records


def plan_records(
    text: str, *, tool: str, stage: str, ids: Mapping[str, str] | None = None
) -> list[dict]:
    """Summarize every action and changed top-level field; values are opt-in."""
    counts, resources = plan_changes(text)
    records = [
        error_record(
            None,
            tool=tool,
            stage=stage,
            code="plan_changes",
            outcome="changes",
            ids=ids,
            counts=counts,
        )
    ]
    for resource in resources:
        fields = {
            **(ids or {}),
            "resource": resource["resource"],
            **({"role": resource["role"]} if "role" in resource else {}),
            "action": resource["action"],
            "importing": int(resource["importing"]),
        }
        names = resource["names"]
        for offset in range(0, max(1, len(names)), MAX_VALUES):
            records.append(
                error_record(
                    None,
                    tool=tool,
                    stage=stage,
                    code="plan_resource",
                    outcome="changes",
                    ids=fields,
                    counts={"attributes": len(names), "offset": offset},
                    names=names[offset : offset + MAX_VALUES],
                )
            )
        if resource["policy_names"]:
            records.append(
                error_record(
                    None,
                    tool=tool,
                    stage=stage,
                    code="plan_resource",
                    outcome="changes",
                    ids={**fields, "field": _ACTIONS_BLOCK},
                    counts={"attributes": len(resource["policy_names"])},
                    names=resource["policy_names"],
                )
            )
        for name, transition in resource["transitions"].items():
            if transition:
                records.append(
                    error_record(
                        ToolSummaryError(
                            f"{name}: {transition['before']} -> {transition['after']}"
                        ),
                        tool=tool,
                        stage=stage,
                        code="plan_setting",
                        outcome="changes",
                        ids={**fields, "field": name},
                    )
                )
    return records


def _read(path: str | None) -> str:
    try:
        return Path(path).read_text(errors="replace") if path else ""
    except OSError:
        return ""


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("parser", choices=("terraform", "wrangler", "none"))
    parser.add_argument("--tool", required=True)
    parser.add_argument("--stage", required=True)
    parser.add_argument("--exit", type=int, default=0, dest="exit_code")
    parser.add_argument("--log")
    parser.add_argument("--id", action="append", default=[], dest="ids")
    args = parser.parse_args(argv)
    ids = dict(item.split("=", 1) for item in args.ids if "=" in item)
    try:
        text = _read(args.log)
        if args.exit_code:
            records = failure_records(
                args.parser,
                text,
                tool=args.tool,
                stage=args.stage,
                exit_code=args.exit_code,
                ids=ids,
            )
            level = "error"
        elif args.parser == "terraform":
            records = plan_records(text, tool=args.tool, stage=args.stage, ids=ids)
            level = "notice"
        else:
            records, level = [], "notice"
        for record in records:
            print(annotation(record, level))
    except Exception as error:
        if args.parser == "terraform" and not args.exit_code:
            if isinstance(error, PlanSummaryError):
                failure = error
            else:
                failure = PlanSummaryError(
                    "unexpected_parser_error",
                    "Unexpected plan parser failure; inspect parser before apply.",
                )
            print(
                annotation(
                    error_record(
                        failure,
                        tool=args.tool,
                        stage=args.stage,
                        code="summary_failed",
                        ids={**ids, **failure.resource_ids, "reason": failure.reason},
                    )
                )
            )
            return 1
        print(
            annotation(
                error_record(
                    error, tool="tool_log", stage="summary", code="summary_failed"
                )
            )
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
