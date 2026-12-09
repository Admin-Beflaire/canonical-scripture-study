"""Portable Cloudflare export/import helpers for the protected recovery kit.

The instructed configuration names bucket roles; never derive portable keys
from local account IDs. Maintenance must provide the coherent checkpoint and
validate restored data before any serving or resume.
"""

import argparse
import configparser
import json
import os
from pathlib import Path
import re
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "github/recovery"))
from common import descriptor, environment, load, phase, run, save


def configuration(path):
    cfg = load(path)
    if (
        not re.fullmatch(r"[a-f0-9]{32}", cfg["account_id"])
        or not re.fullmatch(r"[a-f0-9-]{36}", cfg["database_id"])
        or cfg["family"] not in ("legacy", "candidate")
        or not cfg.get("checkpoint_ref")
        or cfg.get("writes_and_cleanup_paused") is not True
        or cfg.get("rights_checked") is not True
    ):
        raise RuntimeError("Coherent instructed recovery configuration required")
    roles = cfg["buckets"]
    expected = {"serving", "inputs"} if cfg["family"] == "candidate" else {"serving"}
    if set(roles) != expected or len(set(roles.values())) != len(roles):
        raise RuntimeError("Bucket roles are incomplete or overlap")
    if any(
        not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,62}", bucket)
        for bucket in roles.values()
    ):
        raise RuntimeError("Invalid bucket setting")
    if (
        cfg["bindings"].get("account_id") != cfg["account_id"]
        or cfg["bindings"].get("database_id") != cfg["database_id"]
        or cfg["bindings"].get("buckets") != roles
    ):
        raise RuntimeError("Non-secret binding map inconsistent with selected data")
    if not re.fullmatch(
        r"[a-zA-Z0-9_-]{1,63}", cfg["bindings"].get("database_name", "")
    ):
        raise RuntimeError("Database name missing")
    client = configparser.ConfigParser(interpolation=None)
    client.read(os.environ["RECOVERY_R2_CONFIG"])
    remote = client["r2"]
    if (
        set(client.sections()) != {"r2"}
        or remote.get("type") != "s3"
        or remote.get("endpoint")
        != "https://" + cfg["account_id"] + ".r2.cloudflarestorage.com"
    ):
        raise RuntimeError("Selected account R2 endpoint mismatch")
    if not isinstance(cfg.get("omissions"), list):
        raise RuntimeError("Explicit omissions inventory required")
    return cfg


def d1(cfg, operation, *args):
    root = Path(__file__).resolve().parents[2]
    with tempfile.TemporaryDirectory() as tmp:
        config = Path(tmp) / "wrangler.json"
        save(
            config,
            {
                "name": "css-recovery",
                "account_id": cfg["account_id"],
                "d1_databases": [
                    {
                        "binding": "DATA_DB",
                        "database_id": cfg["database_id"],
                        "database_name": cfg["bindings"]["database_name"],
                    }
                ],
            },
        )
        return run(
            [
                root / "node_modules/.bin/wrangler",
                "d1",
                operation,
                "DATA_DB",
                "--remote",
                "--config",
                config,
                *args,
            ],
            env=d1_env(cfg),
        )


def d1_env(cfg):
    return {
        **environment("CLOUDFLARE_API_TOKEN"),
        "CLOUDFLARE_ACCOUNT_ID": cfg["account_id"],
        "CI": "true",
        "WRANGLER_SEND_METRICS": "false",
    }


def query(cfg, sql):
    result = json.loads(d1(cfg, "execute", "--json", "--command", sql))
    if len(result) != 1 or result[0].get("success") is not True:
        raise RuntimeError("D1 inventory query failed")
    return result[0]["results"]


def captured_basis(cfg):
    if cfg["family"] == "legacy":
        return {
            "selection": query(cfg, "SELECT * FROM release_selection"),
            "objects": query(
                cfg,
                "SELECT registered_locator AS object_key, byte_count, sha256 FROM artifacts ORDER BY id",
            ),
        }
    scopes = query(
        cfg,
        "SELECT s.*, g.component_id, g.format, g.coordinate_version, g.reader_scheme_version, g.basis_digest, g.coverage_state FROM scope s JOIN scope_generation g ON g.scope_id=s.id AND g.generation=s.active_generation ORDER BY s.id",
    )
    objects = query(
        cfg,
        "SELECT object_key, byte_count, sha256, state, format, input_method_digest, header_length, header_digest FROM object WHERE state != 'retired' ORDER BY object_key",
    )
    if any(obj["state"] != "available" for obj in objects):
        raise RuntimeError("Unresolved object deletion; reconcile before export")
    originals = query(
        cfg,
        "SELECT locator AS object_key, byte_count, sha256 FROM control_original ORDER BY locator",
    )
    return {"scopes": scopes, "objects": objects, "originals": originals}


def rclone(*args, output=None):
    return run(
        [
            os.environ["RECOVERY_RCLONE"],
            "--config",
            os.environ["RECOVERY_R2_CONFIG"],
            *args,
        ],
        env=environment(),
        output=output,
    )


def object_list(bucket):
    items = json.loads(rclone("lsjson", "r2:" + bucket, "--recursive", "--files-only"))
    if len({item["Path"] for item in items}) != len(items):
        raise RuntimeError("Duplicate object key")
    return sorted(items, key=lambda item: item["Path"])


def valid_key(key):
    # rclone handles canonical object paths; refuse ambiguous paths rather than
    # silently normalize a key. Existing evidence uses opaque slash-separated keys.
    if (
        not key
        or any(part in ("", ".", "..") for part in key.split("/"))
        or "\\" in key
    ):
        raise RuntimeError("Object key cannot be copied losslessly")


def export_bucket(role, bucket, out):
    objects = []
    before = object_list(bucket)
    for index, item in enumerate(before):
        key = item["Path"]
        valid_key(key)
        local = out / "objects" / role / str(index)
        local.parent.mkdir(parents=True, exist_ok=True)
        with local.open("wb") as stream:
            rclone("cat", f"r2:{bucket}/{key}", output=stream)
        saved = descriptor(local)
        if saved["bytes"] != item["Size"]:
            raise RuntimeError("Object export size mismatch")
        objects.append(
            {
                "key": key,
                "role": role,
                "file": local.relative_to(out).as_posix(),
                **saved,
            }
        )
    if object_list(bucket) != before:
        raise RuntimeError("Bucket changed during export")
    return objects


def export_data(cfg, out):
    phase("data_export")
    out.mkdir()
    before = captured_basis(cfg)
    d1(cfg, "export", "--output", out / "database.sql", "--skip-confirmation")
    if not (out / "database.sql").stat().st_size:
        raise RuntimeError("Empty database export")
    objects = [
        obj
        for role, bucket in sorted(cfg["buckets"].items())
        for obj in export_bucket(role, bucket, out)
    ]
    if captured_basis(cfg) != before:
        raise RuntimeError("Selected data changed during export")
    verify_referenced_objects(before, objects)
    # Explicit allowlist: no credentials or state, only source-use and resource inventory.
    save(
        out / "inventory.json",
        {
            "family": cfg["family"],
            "checkpoint_ref": cfg["checkpoint_ref"],
            "buckets": cfg["buckets"],
            "account_id": cfg["account_id"],
            "database_id": cfg["database_id"],
            "basis": before,
            "objects": objects,
            "omissions": cfg["omissions"],
            "database": descriptor(out / "database.sql"),
        },
    )


def verify_referenced_objects(basis, objects):
    stored = {(obj["role"], obj["key"]): obj for obj in objects}
    for role, references in (
        ("serving", basis["objects"]),
        ("inputs", basis.get("originals", [])),
    ):
        for obj in references:
            match = stored.get((role, obj["object_key"]))
            if (
                not match
                or match["sha256"] != obj["sha256"]
                or match["bytes"] != obj["byte_count"]
            ):
                raise RuntimeError("Referenced object missing or unverified")


def validate_replacement(cfg, inventory):
    if inventory["family"] != cfg["family"] or set(inventory["buckets"]) != set(
        cfg["buckets"]
    ):
        raise RuntimeError("Replacement roles or migration family differ")
    if cfg["account_id"] == inventory["account_id"] and (
        cfg["database_id"] == inventory["database_id"]
        or set(cfg["buckets"].values()) & set(inventory["buckets"].values())
    ):
        raise RuntimeError("Original resources are not an isolated replacement")


def import_data(cfg, source):
    """A separately authorized bootstrap into empty replacement resources only."""
    phase("restore_preflight")
    inventory = load(source / "inventory.json")
    validate_replacement(cfg, inventory)
    verify_referenced_objects(inventory["basis"], inventory["objects"])
    tables = query(
        cfg,
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT GLOB '_cf_*'",
    )
    if tables or any(object_list(bucket) for bucket in cfg["buckets"].values()):
        raise RuntimeError("Replacement resources are not empty")
    if descriptor(source / "database.sql") != inventory["database"]:
        raise RuntimeError("Database export integrity mismatch")
    keys = set()
    for obj in inventory["objects"]:
        key = (obj["role"], obj["key"])
        if obj["role"] not in cfg["buckets"] or key in keys:
            raise RuntimeError("Invalid or duplicate portable object identity")
        keys.add(key)
        local = source / obj["file"]
        if not local.resolve().is_relative_to(source.resolve()) or descriptor(
            local
        ) != {"bytes": obj["bytes"], "sha256": obj["sha256"]}:
            raise RuntimeError("Object export integrity mismatch")
        valid_key(obj["key"])
    phase("r2_import")
    for obj in inventory["objects"]:
        remote = "r2:" + cfg["buckets"][obj["role"]] + "/" + obj["key"]
        rclone("copyto", source / obj["file"], remote, "--immutable")
        with tempfile.TemporaryDirectory() as tmp:
            check = Path(tmp) / "readback"
            with check.open("wb") as stream:
                rclone("cat", remote, output=stream)
            if descriptor(check) != {"bytes": obj["bytes"], "sha256": obj["sha256"]}:
                raise RuntimeError("Restored object readback mismatch")
    phase("d1_import")
    d1(cfg, "execute", "--file", source / "database.sql", "--yes")
    phase("basis_verify")
    if captured_basis(cfg) != inventory["basis"]:
        raise RuntimeError("Restored database basis mismatch")
    # This does NOT resume tasks, enable routes, deploy or validate restored corrections.


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("operation", choices=("export-data", "import-data"))
    parser.add_argument("configuration", type=Path)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    cfg = configuration(args.configuration)
    if args.operation == "export-data":
        export_data(cfg, args.directory)
    elif os.environ.get("RECOVERY_RESTORE_APPROVAL") == "RESTORE-ISOLATED":
        import_data(cfg, args.directory)
    else:
        raise RuntimeError("Separate isolated restore authorization required")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print("Cloudflare recovery helper blocked or incomplete", file=sys.stderr)
        sys.exit(1)
