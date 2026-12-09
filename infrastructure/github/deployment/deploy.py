"""Authorized deployment runner. Failures are reported as safe records, never raw tool output."""

import argparse
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.request

from css_shared.error_record import OwnMessage, annotation, error_record
from css_shared.tool_log import failure_records


PHASES = ("deploy", "receipt")


class DeploymentError(OwnMessage, Exception):
    """Our own fixed-word message, with the status or code the provider gave."""

    def __init__(self, message, *, http_status=None, provider_code=None, records=None):
        super().__init__(message)
        self.http_status = http_status
        self.provider_code = provider_code
        self.records = records


def logged_text(log):
    log.flush()
    path = getattr(log, "name", None)
    return (
        Path(path).read_text(errors="replace")
        if isinstance(path, str) and Path(path).is_file()
        else ""
    )


def smoke_failure(text, exit_code):
    match = re.search(
        r"^CSS_SMOKE_FAILURE (authenticated_request|unauthenticated_request|"
        r"unauthenticated_status|authenticated_status|protocol_decode|"
        r"protocol_response|rpc_refused|negotiation|discovery|forbidden_tool_status) "
        r"(initialize|ping|tools_list|tools_call) "
        r"(none|2025-11-25|2025-06-18|2025-03-26) "
        r"(none|[1-5][0-9]{2}) (none|-?[0-9]{1,10})$",
        text,
        re.MULTILINE,
    )
    return error_record(
        None,
        tool="deploy",
        stage="http_check",
        code=match[1] if match else "http_check_failed",
        exit_code=exit_code,
        ids={"rpc_method": match[2], "protocol": match[3]} if match else None,
        http_status=int(match[4]) if match and match[4] != "none" else None,
        provider_code=int(match[5]) if match and match[5] != "none" else None,
    )


def run(command, log, env=None, stage="command"):
    # No shell, inherited deployment credentials, raw exception text or tool output.
    safe_env = {
        k: v
        for k, v in os.environ.items()
        if k
        not in {
            "CLOUDFLARE_API_TOKEN",
            "DEPLOYMENT_ACCESS_CLIENT_ID",
            "DEPLOYMENT_ACCESS_CLIENT_SECRET",
            "PLATFORM_STATE_TOKEN",
        }
    }
    safe_env.update(env or {})
    result = subprocess.run(command, stdout=log, stderr=log, env=safe_env)
    if result.returncode:
        # The tool's own output stays in a private file that is removed after the run.
        text = logged_text(log)
        records = (
            [smoke_failure(text, result.returncode)]
            if stage == "http_check"
            else failure_records(
                "wrangler",
                text,
                tool="deploy",
                stage=stage,
                exit_code=result.returncode,
            )
        )
        raise DeploymentError("Deployment phase failed", records=records)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise DeploymentError("Provider redirect refused")


def api(path, token, payload=None):
    request = urllib.request.Request(
        "https://api.cloudflare.com/client/v4/" + path,
        data=None if payload is None else json.dumps(payload).encode(),
        headers={
            "Authorization": "Bearer " + token,
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.build_opener(NoRedirect()).open(
            request, timeout=30
        ) as response:
            data = json.load(response)
    except urllib.error.HTTPError as exc:
        raise DeploymentError("Provider request failed", http_status=exc.code) from None
    if data.get("success") is not True:
        errors = data.get("errors")
        code = (
            errors[0].get("code")
            if isinstance(errors, list) and errors and isinstance(errors[0], dict)
            else None
        )
        raise DeploymentError(
            "Provider check failed",
            provider_code=code if isinstance(code, int) else None,
        )
    return data["result"]


def compatible(versions, supported):
    if (
        not isinstance(versions, dict)
        or not versions
        or any(
            key not in supported or value not in supported[key]
            for key, value in versions.items()
        )
    ):
        raise DeploymentError("Selected data is incompatible with this code")


def migration_family(slot):
    if slot not in ("legacy", "candidate"):
        raise DeploymentError("Explicit migration family required")
    return slot


def stage_migrations(trusted, work, slot):
    """The single declarative sequence, filtered into a temporary Wrangler directory."""
    source = trusted / "schemas/migrations"
    target = work / "migrations"
    target.mkdir(exist_ok=False)
    for path in sorted(source.glob("*.sql")):
        number = int(path.name[:4])
        if (number >= 25) == (slot == "candidate"):
            shutil.copyfile(path, target / path.name)
    names = sorted(p.name for p in target.glob("*.sql"))
    if not names or (slot == "candidate" and not names[0].startswith("0025_")):
        raise DeploymentError("Selected migration family unavailable")
    return target, names


def migration_preflight(query, names, slot):
    """Reject a wrong family, an unknown schema, or a non-prefix migration ledger."""
    tables = {
        r["name"]
        for r in query(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT GLOB '_cf_*'"
        )
    }
    if "d1_migrations" not in tables:
        if tables:
            raise DeploymentError("Nonempty database has no migration ledger")
        return
    applied = [r["name"] for r in query("SELECT name FROM d1_migrations ORDER BY id")]
    if applied != names[: len(applied)]:
        raise DeploymentError(
            "Database migration ledger does not match selected family"
        )
    if (
        slot == "candidate"
        and ("releases" in tables or "release_selection" in tables)
        or slot == "legacy"
        and "scope_generation" in tables
    ):
        raise DeploymentError("Database has incompatible schema family")


def candidate_selection(query, supported):
    if "scope_evidence" not in supported:
        raise DeploymentError("Selected code has no active-scope compatibility")
    if not query(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='scope_generation'"
    ):
        return []
    rows = query(
        "SELECT g.scope_id, g.generation, g.format, g.coordinate_version, g.reader_scheme_version, g.basis_digest "
        "FROM scope_generation g JOIN scope s ON s.id=g.scope_id AND s.active_generation=g.generation ORDER BY g.scope_id"
    )
    for row in rows:
        versions = {
            "scope_evidence": row["format"],
            "native_reference": row["coordinate_version"],
        }
        if row["reader_scheme_version"] is not None:
            versions["reader_scheme_version"] = row["reader_scheme_version"]
        compatible(versions, supported)
    return rows


def selection(query, supported):
    exists = query(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='release_selection'"
    )
    if not exists:
        # Only a genuinely empty database can take the initial migrations.
        if query(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='releases'"
        ):
            raise DeploymentError("Incomplete schema")
        return None
    rows = query(
        "SELECT s.current_release_id, r.schema_versions_json FROM release_selection s LEFT JOIN releases r ON r.id=s.current_release_id WHERE s.singleton_id=1"
    )
    if len(rows) != 1:
        raise DeploymentError("Invalid release selection")
    row = rows[0]
    if row["current_release_id"] is not None:
        compatible(json.loads(row["schema_versions_json"]), supported)
    return row["current_release_id"]


def check_bindings(settings, config):
    bindings = {b["name"]: b for b in settings["bindings"]}
    expected_d1 = {
        entry["binding"]: entry["database_id"] for entry in config["d1_databases"]
    }
    actual_d1 = {
        name: entry.get("id")
        for name, entry in bindings.items()
        if entry.get("type") == "d1"
    }
    if actual_d1 != expected_d1:
        raise DeploymentError("D1 binding mismatch")
    expected_buckets = {
        entry.get("binding", "PRIVATE_OBJECTS"): entry["bucket_name"]
        for entry in config["r2_buckets"]
    }
    actual_buckets = {
        name: entry["bucket_name"]
        for name, entry in bindings.items()
        if "bucket_name" in entry
    }
    if actual_buckets != expected_buckets:
        raise DeploymentError("R2 binding mismatch")
    expected_kv = {
        entry["binding"]: entry["id"] for entry in config.get("kv_namespaces", [])
    }
    actual_kv = {
        name: entry.get("namespace_id")
        for name, entry in bindings.items()
        if entry.get("type") == "kv_namespace"
    }
    if actual_kv != expected_kv:
        raise DeploymentError("KV binding mismatch")
    for key, value in config["vars"].items():
        actual = bindings.get(key, {})
        if actual.get("type") == "json":
            actual_value = actual.get("json")
        else:
            actual_value = actual.get("text")
        if actual_value != value:
            raise DeploymentError("Runtime setting mismatch")


def deployment_inputs(root, role):
    token = os.environ["CLOUDFLARE_API_TOKEN"]
    check_id = os.environ["DEPLOYMENT_ACCESS_CLIENT_ID"]
    check_secret = os.environ["DEPLOYMENT_ACCESS_CLIENT_SECRET"]
    if not token or not check_id or not check_secret:
        raise DeploymentError("Missing deployment credentials")
    config_path = root / "dist/config" / (role + ".json")
    config = json.loads(config_path.read_text())
    if config.get("vars", {}).get("DEPLOYMENT_CLIENT_ID") != check_id:
        raise DeploymentError("Selected Worker does not enforce deployment identity")
    supported = json.loads(
        (root / "infrastructure/github/deployment/compatibility.json").read_text()
    )
    slot = migration_family(os.environ.get("INSTANCE_SLOT"))
    migrate_only = os.environ.get("MIGRATION_ONLY") == "true"
    if migrate_only and (
        slot != "candidate" or os.environ.get("APPROVAL") != "MIGRATE"
    ):
        raise DeploymentError("Candidate migration-only approval required")
    if slot == "candidate" and not migrate_only:
        supported = supported.get("candidate", {}).get(role, {})
        if "scope_evidence" not in supported:
            raise DeploymentError("Selected Worker has no active-scope compatibility")
    elif slot == "legacy":
        # A Worker that reads only active scopes must never replace the legacy one.
        readable = role in supported.get("legacy_roles", [role])
        supported = {
            k: v for k, v in supported.items() if k not in ("candidate", "legacy_roles")
        }
        if "evidence_records" not in supported or not readable:
            raise DeploymentError("Selected code is not legacy-compatible")
    return (
        config_path,
        config,
        supported,
        slot,
        migrate_only,
        token,
        check_id,
        check_secret,
    )


def check_migration_target(query, trusted, work, slot, migrate_only, supported):
    migration_dir, names = stage_migrations(trusted, work, slot)
    migration_preflight(query, names, slot)
    selected = selection if slot == "legacy" else candidate_selection
    if migrate_only:
        # Provisioning can initialize the isolated schema without deploying unfinished Workers.
        if query(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='scope_generation'"
        ) and query("SELECT 1 FROM scope_generation LIMIT 1"):
            raise DeploymentError("Migration-only is limited to an unloaded candidate")
        current = None
    else:
        current = selected(query, supported)
    return migration_dir, names, selected, current


def migration_receipt(query, names, slot, work):
    migration_preflight(query, names, slot)
    if [
        r["name"] for r in query("SELECT name FROM d1_migrations ORDER BY id")
    ] != names:
        raise DeploymentError("Migration ledger not complete")
    (work / "receipt.json").write_text(
        json.dumps(
            {
                "commit": os.environ["SELECTED_SHA"],
                "run": os.environ["ATTEMPT_ID"],
                "instance": slot,
                "migrations": "applied",
                "deployment": "not_performed",
            }
        )
    )


def deploy(root, trusted, work, role):
    (
        config_path,
        config,
        supported,
        slot,
        migrate_only,
        token,
        check_id,
        check_secret,
    ) = deployment_inputs(root, role)
    account = config["account_id"]
    database = config["d1_databases"][0]["database_id"]

    def query(sql):
        result = api(
            f"accounts/{account}/d1/database/{database}/query", token, {"sql": sql}
        )
        if len(result) != 1 or result[0].get("success") is not True:
            raise DeploymentError("D1 check failed")
        return result[0]["results"]

    migration_dir, names, selected, current = check_migration_target(
        query, trusted, work, slot, migrate_only, supported
    )
    with (work / "deployment.log").open("a") as log:
        config["d1_databases"][0]["migrations_dir"] = str(migration_dir)
        config_path.write_text(json.dumps(config))
        provider_env = {"CLOUDFLARE_API_TOKEN": token, "CLOUDFLARE_ACCOUNT_ID": account}
        wrangler = str(root / "node_modules/.bin/wrangler")
        run(
            [
                wrangler,
                "d1",
                "migrations",
                "apply",
                "DATA_DB",
                "--remote",
                "--config",
                str(config_path),
            ],
            log,
            provider_env,
            "migrations",
        )
        if migrate_only:
            migration_receipt(query, names, slot, work)
            return
        if selected(query, supported) != current:
            raise DeploymentError(
                "Selection changed during migration; retry against current data"
            )
        run(
            [wrangler, "deploy", "--config", str(config_path)],
            log,
            provider_env,
            "wrangler_deploy",
        )
        settings = api(
            f"accounts/{account}/workers/scripts/{config['name']}/settings", token
        )
        check_bindings(settings, config)
        alternate = api(
            f"accounts/{account}/workers/scripts/{config['name']}/subdomain", token
        )
        if (
            alternate.get("enabled") is not False
            or alternate.get("previews_enabled") is not False
        ):
            raise DeploymentError("Alternate Worker access is enabled")
        run(
            [
                "node",
                str(trusted / "infrastructure/github/deployment/smoke.mjs"),
                config["vars"]["HOSTNAME"],
            ],
            log,
            {
                "DEPLOYMENT_ACCESS_CLIENT_ID": check_id,
                "DEPLOYMENT_ACCESS_CLIENT_SECRET": check_secret,
            },
            "http_check",
        )
        if selected(query, supported) != current:
            raise DeploymentError(
                "Selection changed during deployment; recheck compatibility"
            )
        receipt = {
            "commit": os.environ["SELECTED_SHA"],
            "run": os.environ["ATTEMPT_ID"],
            "target": role,
            "instance": slot,
            "selected_data": current,
            "http_checks": "passed",
            "host_observations": "not_performed",
        }
        (work / "receipt.json").write_text(json.dumps(receipt))


def receipt(trusted, work):
    # Reuse the checked private release transport, with a separate tag for deployment receipts.
    spec = importlib.util.spec_from_file_location(
        "private_transport", trusted / "infrastructure/github/platform_state.py"
    )
    transport = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(transport)
    transport.TAG = transport.DIAGNOSTICS_TAG
    attempt = os.environ["ATTEMPT_ID"]
    if not transport.SAFE_ID.fullmatch(attempt):
        raise DeploymentError("Invalid run identity")
    path = work / "receipt.json"
    if not path.exists():
        return
    transport.retain_receipt(f"deploy--{attempt}--receipt.json", path.read_bytes())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("phase", choices=PHASES)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--trusted", type=Path, required=True)
    parser.add_argument("--work", type=Path, required=True)
    parser.add_argument("--target", choices=("study", "control"), required=True)
    args = parser.parse_args()
    if args.phase == "deploy":
        deploy(args.root, args.trusted, args.work, args.target)
    else:
        receipt(args.trusted, args.work)
    print("Deployment " + args.phase + " phase passed")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        phase = sys.argv[1] if sys.argv[1:2] and sys.argv[1] in PHASES else "startup"
        records = getattr(exc, "records", None) or [
            error_record(
                exc,
                tool="deploy",
                stage=phase,
                code="deployment_failed",
                http_status=getattr(exc, "http_status", None),
                provider_code=getattr(exc, "provider_code", None),
            )
        ]
        for record in records:
            print(annotation(record))
        sys.exit(1)
