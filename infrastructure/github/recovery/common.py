"""Shared local recovery primitives; no provider response is printed."""

import hashlib
import json
import os
from pathlib import Path
import subprocess


def run(command, *, cwd=None, env=None, output=None):
    result = subprocess.run(
        [str(item) for item in command],
        cwd=cwd,
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE if output is None else output,
        stderr=subprocess.PIPE,
        check=False,
    )
    if result.returncode:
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
