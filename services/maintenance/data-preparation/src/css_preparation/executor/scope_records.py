"""Private, checked reusable operation outputs; no publication authority."""

from __future__ import annotations

import json
import re

from ..contracts import unit_result
from ..prepare.direct import ScopeInput
from ..prepare.evidence import canonical_digest
from ..prepare.records import RecordError
from .records import check_record_ref


def original_identity(locator: str, sha256: str, byte_count: int) -> str:
    """The registered component input identity binds its exact retained bytes."""
    return canonical_digest(
        {"locator": locator, "sha256": sha256, "byte_count": byte_count}
    )


def checked_retained_original(storage, revision, component, pin):
    """Bind the Control-provided pin to an eligible registered source component."""
    if (
        not isinstance(pin, dict)
        or set(pin) != {"locator", "sha256", "byte_count"}
        or not isinstance(pin["sha256"], str)
        or not re.fullmatch(r"[a-f0-9]{64}", pin["sha256"])
        or type(pin["byte_count"]) is not int
        or not 0 < pin["byte_count"] <= 64_000_000
        or pin["locator"] != f"originals/{revision}/{pin['sha256']}/original"
    ):
        raise RecordError("Invalid retained original identity")
    rows = storage.select(
        "SELECT id, input_identity FROM eligible_component "
        "WHERE source_revision_id = ? AND component = ?",
        [revision, component],
    )
    if len(rows) != 1 or rows[0]["input_identity"] != original_identity(**pin):
        raise RecordError("Input is not the exact admitted retained component")
    return rows[0]["id"]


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


def operation_result(storage, job, run_id, recheck, basis, operation, payload):
    recheck()
    ref = save_operation(storage, job, basis, operation, payload, run_id)
    return unit_result(
        job,
        run_id,
        "succeeded",
        completed_extent=job["native_extent"],
        remaining_extent={},
        output_refs=[ref],
        checkpoint_ref=ref,
        quality_receipt_ref=ref if job["kind"] == "quality" else None,
    )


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


def registered_scope(
    job,
    storage,
    *,
    revision,
    component,
    extent,
    coordinate,
    format,
    input_identity,
    method,
    extent_order=0,
    read_active=False,
):
    """Resolve an admitted inactive scope, or the exact active correction basis."""
    constraints = job["constraints"]
    generation = constraints.get("generation")
    if type(generation) is not int or generation < 1:
        raise RecordError("Control must name the exact candidate generation")
    rows = storage.select(
        "SELECT c.id, c.input_identity, s.active_generation, g.basis_digest "
        "FROM scope s JOIN eligible_component c ON c.source_id = s.source_id "
        "LEFT JOIN scope_generation g ON g.scope_id = s.id AND g.generation = s.active_generation "
        "WHERE s.id = ? AND s.native_scope = ? AND s.withdrawn = 0 "
        "AND c.source_revision_id = ? AND c.component = ?",
        [constraints["scope_id"], extent, revision, component],
    )
    expected = constraints["expected_scope_basis"]
    if (
        len(rows) != 1
        or rows[0]["input_identity"] != input_identity
        or rows[0]["basis_digest"] != expected
        or (rows[0]["active_generation"] == generation) != read_active
    ):
        raise RecordError("Scope, admission or exact retained input basis differs")
    if read_active and storage.select(
        "SELECT basis_digest FROM active_scope WHERE scope_id = ? AND generation = ?",
        [constraints["scope_id"], generation],
    ) != [{"basis_digest": expected}]:
        raise RecordError("Correction requires the exact eligible active scope")
    return ScopeInput(
        constraints["scope_id"],
        generation,
        rows[0]["id"],
        revision,
        coordinate,
        format,
        method,
        expected,
        extent_order,
    )


def retained_bytes(storage, locator, sha256, byte_count):
    """Read only a registered exact original; never reacquire on a cache miss."""
    import hashlib

    if not locator.startswith("originals/"):
        raise RecordError("Input must name the protected original")
    data = storage.read_blob(locator)
    if len(data) != byte_count or hashlib.sha256(data).hexdigest() != sha256:
        raise RecordError("Retained original differs from registered bytes")
    return data
