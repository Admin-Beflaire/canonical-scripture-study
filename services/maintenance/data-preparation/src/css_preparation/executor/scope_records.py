"""Private, checked reusable operation outputs; no publication authority."""

from __future__ import annotations

import json

from ..prepare.evidence import canonical_digest
from ..prepare.records import RecordError
from .records import check_record_ref


def original_identity(locator: str, sha256: str, byte_count: int) -> str:
    """The registered component input identity binds its exact retained bytes."""
    return canonical_digest(
        {"locator": locator, "sha256": sha256, "byte_count": byte_count}
    )


def save_operation(storage, job, basis, operation, payload, run_id):
    """Reuse the existing immutable private record store and check its readback."""
    record = {
        "format": "direct-operation/1",
        "basis": basis,
        "operation": operation,
        "task_id": job["task_id"],
        "task_revision": job["task_revision"],
        "run_id": run_id,
        "recipe_revision": job["recipe_revision"],
        "native_extent": job["native_extent"],
        "unit_id": job["unit_id"],
        "attempt": job["attempt"],
        "task_basis": job["basis_digest"],
        "payload": payload,
    }
    data = json.dumps(
        record, sort_keys=True, ensure_ascii=False, separators=(",", ":")
    ).encode()
    store = storage.receipt_store()
    ref = store.save(data)
    saved = store.load(ref)
    check_record_ref(ref, saved)
    if saved != data:
        raise RecordError("Private operation output differs from readback")
    return ref


def read_operations(storage, job, basis):
    """Only dependencies named by Control may supply reusable operation outputs."""
    store = storage.receipt_store()
    result = {}
    refs = list(job["dependency_refs"])
    if job.get("checkpoint_ref") is not None:
        refs.append(job["checkpoint_ref"])
    seen = set()
    for ref in refs:
        if ref["artifact_id"] in seen:
            continue
        seen.add(ref["artifact_id"])
        data = store.load(ref)
        check_record_ref(ref, data)
        record = json.loads(data)
        if record.get("format") != "direct-operation/1" or record.get("basis") != basis:
            raise RecordError("Operation output uses a different input or method basis")
        if ref == job.get("checkpoint_ref") and any(
            record.get(key) != job[key]
            for key in ("task_id", "unit_id", "recipe_revision", "native_extent")
        ):
            raise RecordError("Checkpoint belongs to another operation")
        result.setdefault(record["operation"], []).append(record["payload"])
    return result
