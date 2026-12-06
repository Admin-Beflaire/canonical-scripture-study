"""Private, fixed-field recovery receipts; never retain raw command output."""

import argparse
import json
import os
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import platform_state as transport
from common import ARCHIVE, PHASES, load


def identity():
    operation = os.environ["OPERATION"]
    instance = os.environ["INSTANCE_SLOT"]
    commit = os.environ["SELECTED_SHA"]
    attempt = os.environ["ATTEMPT_ID"]
    if (
        operation not in ("copy", "restore")
        or instance not in ("legacy", "candidate")
        or not re.fullmatch(r"[0-9a-f]{40}", commit)
        or not transport.SAFE_ID.fullmatch(attempt)
    ):
        raise RuntimeError("Invalid recovery attempt identity")
    return {
        "operation": operation,
        "instance": instance,
        "commit": commit,
        "run": attempt,
    }


def progress(path):
    # Project only recognized phase names, archive names and numerical exit code.
    if not path.exists():
        return {}
    value = load(path)
    record = {"phase": value["phase"]} if value.get("phase") in PHASES else {}
    for name in ("archive", "subject"):
        if isinstance(value.get(name), str) and ARCHIVE.fullmatch(value[name]):
            record[name] = value[name]
    code = value.get("exit_code")
    if type(code) is int and -255 <= code <= 255:
        record["exit_code"] = code
    return record


def retain(stage, path):
    record = identity()
    transport.TAG = "recovery-diagnostics"
    release = transport.release(create=stage == "begin")
    if release is None:
        raise RuntimeError("Private recovery receipt release unavailable")
    names = {asset["name"] for asset in transport.assets(release)}
    prefix = "recovery--" + record["run"] + "--"
    if stage == "begin":
        if len(names) + 2 > 1000 or prefix + "begin.json" in names:
            raise RuntimeError("Private recovery receipt capacity or identity conflict")
        record["outcome"] = "started"
    else:
        if prefix + "begin.json" not in names:
            raise RuntimeError("Missing recovery begin receipt")
        outcome = os.environ["RECOVERY_OUTCOME"]
        if outcome not in ("success", "failure", "cancelled", "skipped"):
            raise RuntimeError("Invalid recovery outcome")
        record["outcome"] = outcome
        record.update(progress(path))
        if outcome == "success" and record.get("phase") != "complete":
            raise RuntimeError("Missing recovery completion evidence")
    data = json.dumps(record, sort_keys=True).encode()
    saved = transport.upload(release, prefix + stage + ".json", data)
    if transport.download(saved) != data:
        raise RuntimeError("Private recovery receipt verification failed")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("stage", choices=("begin", "finish"))
    parser.add_argument("journal", type=Path)
    args = parser.parse_args()
    retain(args.stage, args.journal)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print(
            "Private recovery receipt unavailable; reconcile privately", file=sys.stderr
        )
        sys.exit(1)
