"""Shared local recovery primitives; no provider response is printed."""

import hashlib
import json
import os
from pathlib import Path
import re
import subprocess


ARCHIVE = re.compile(r"css-recovery-[0-9]{8}T[0-9]{6}Z-[0-9]+-[0-9]+\.tar\.gz")
PHASES = {
    "history",
    "data_export",
    "archive_create",
    "external_archive_write",
    "external_archive_readback",
    "external_receipt_write",
    "external_receipt_readback",
    "retention_receipt_delete",
    "retention_archive_delete",
    "restore_preflight",
    "r2_import",
    "d1_import",
    "basis_verify",
    "complete",
}


def phase(name, archive=None, subject=None):
    path = os.environ.get("RECOVERY_JOURNAL")
    if not path:
        return
    record = load(path) if Path(path).exists() else {}
    record.pop("exit_code", None)
    record["phase"] = name
    if archive is not None:
        record["archive"] = archive
    if subject is not None:
        record["subject"] = subject
    write_progress(path, record)


def write_progress(path, record):
    target = Path(path)
    tmp = target.with_suffix(".tmp")
    save(tmp, record)
    tmp.replace(target)


def command_failure(code):
    path = os.environ.get("RECOVERY_JOURNAL")
    if path:
        record = load(path) if Path(path).exists() else {}
        if "exit_code" not in record:
            record["exit_code"] = code
            write_progress(path, record)


def run(command, *, cwd=None, env=None, output=None, record_failure=True):
    result = subprocess.run(
        [str(item) for item in command],
        cwd=cwd,
        env=environment() if env is None else env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE if output is None else output,
        stderr=subprocess.PIPE,
        check=False,
    )
    if result.returncode:
        if record_failure:
            command_failure(result.returncode)
        raise RuntimeError("Recovery command failed")
    return result.stdout


def save(path, value):
    Path(path).write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")


def load(path):
    return json.loads(Path(path).read_text())


def digest(path):
    with Path(path).open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def descriptor(path):
    return {"bytes": path.stat().st_size, "sha256": digest(path)}


def environment(*names):
    """Don't inherit other provider credentials into subprocesses."""
    return {
        key: os.environ[key]
        for key in ("PATH", "HOME", "LANG", *names)
        if key in os.environ
    }
