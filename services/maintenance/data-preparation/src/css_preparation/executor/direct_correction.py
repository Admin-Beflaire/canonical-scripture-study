"""Propose a bounded scope correction and replay only verified committed outcomes.

Preparation creates evidence and an exact old/new record batch. It cannot
apply the batch, advance an active basis or issue a publication receipt.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from typing import Callable, Mapping

from ..prepare.evidence import canonical_digest
from ..prepare.records import RecordError
from .scope_candidate import (
    KEYS,
    ScopeCandidate,
    _jsonable,
    _object_row,
    _row_key,
    _same,
    _saved_rows,
)


@dataclass(frozen=True)
class RecordChange:
    table: str
    previous: dict | None
    replacement: dict | None


@dataclass(frozen=True)
class CorrectionBatch:
    scope_id: str
    expected_basis: str
    resulting_basis: str
    changes: tuple[RecordChange, ...]
    objects: tuple[dict, ...]

    @property
    def digest(self):
        return canonical_digest(self.payload())

    def payload(self):
        return {
            "scope_id": self.scope_id,
            "expected_basis": self.expected_basis,
            "resulting_basis": self.resulting_basis,
            "changes": [
                {
                    "table": item.table,
                    "previous": _jsonable(item.previous) if item.previous else None,
                    "replacement": _jsonable(item.replacement)
                    if item.replacement
                    else None,
                }
                for item in self.changes
            ],
            "objects": list(self.objects),
        }


def _rows(candidate, table):
    return {_row_key(table, row): row for row in candidate.rows(table)}


def _changes(previous, replacement, table):
    old, new = _rows(previous, table), _rows(replacement, table)
    return tuple(
        RecordChange(table, old.get(key), new.get(key))
        for key in sorted(old.keys() | new.keys())
        if old.get(key) != new.get(key)
    )


def correction_batch(
    previous: ScopeCandidate, replacement: ScopeCandidate, *, max_records: int
):
    """Compare exact same-generation records and name only changed rows.

    If a caller cannot construct a bounded checked delta from the affected
    shards and key pages, use a separately checked staged replacement instead.
    The limit belongs to the reviewed execution recipe/provider constraints.
    """
    previous.validate()
    replacement.validate()
    if (
        previous.scope_id != replacement.scope_id
        or previous.number != replacement.number
        or replacement.expected_scope_basis != previous.basis
        or type(max_records) is not int
        or max_records <= 0
    ):
        raise RecordError("Correction does not match the exact prior scope basis")
    old_objects = {row["id"]: row for row in previous.objects}
    objects = []
    for row in replacement.objects:
        if row["id"] in old_objects:
            if row != old_objects[row["id"]]:
                raise RecordError("Correction changes an immutable object identity")
        else:
            objects.append(row)
    changes = tuple(
        change for table in KEYS for change in _changes(previous, replacement, table)
    )
    if len(changes) + len(objects) > max_records:
        raise RecordError(
            "Correction exceeds bounded batch; prepare a staged replacement"
        )
    return CorrectionBatch(
        previous.scope_id, previous.basis, replacement.basis, changes, tuple(objects)
    )


def _group_fields(table):
    # Check entire affected reader/native anchors and key page lists, including
    # unexpected rows, rather than only the primary keys named in the batch.
    if table == "passage":
        return ("scheme", "reference_key")
    if table == "exact_key":
        return ("family", "language", "key", "method_version")
    return tuple(key for key in KEYS[table] if key not in ("scope_id", "generation"))


def _group_key(table, row):
    return tuple(row[key] for key in _group_fields(table))


def _affected_groups(batch, passage_refs):
    groups = defaultdict(set)
    groups["scope_generation"].add(())
    groups["passage"].update(passage_refs)
    for change in batch.changes:
        groups[change.table].add(
            _group_key(change.table, change.previous or change.replacement)
        )
    return groups


def _read_groups(previous, storage, table, groups):
    fields = _group_fields(table)
    keys = sorted(groups)
    # At most ten groups per query, staying within the D1 parameter bound.
    for offset in range(0, len(keys), 10):
        page = keys[offset : offset + 10]
        filter_sql = ""
        params = []
        if fields:
            marks = "(" + ", ".join("?" for _ in fields) + ")"
            values = ", ".join(marks for _ in page)
            filter_sql = f"AND ({', '.join(fields)}) IN (VALUES {values})"
            params = [value for key in page for value in key]
        yield from _saved_rows(
            table, previous, storage, filter_sql=filter_sql, filter_params=params
        )


def _verify_preimages(previous, storage, table, groups):
    wanted = {
        _row_key(table, row): row
        for row in previous.rows(table)
        if _group_key(table, row) in groups
    }
    objects = set()
    for row in _read_groups(previous, storage, table, groups):
        if table == "scope_generation":
            # Control receipts are not part of the prepared evidence digest.
            row.pop("quality_receipt", None)
            row.pop("command_scope_receipt", None)
        expected = wanted.pop(_row_key(table, row), None)
        if expected is None or not _same(expected, row):
            raise RecordError("Saved affected correction record differs")
        if row.get("object_id") is not None:
            objects.add(row["object_id"])
    if wanted:
        raise RecordError("Saved affected correction record is missing")
    return objects


def verify_correction_preimages(previous, batch, storage, passage_refs):
    """Check the active preimage and its affected immutable evidence, read-only."""
    objects = set()
    for table, groups in _affected_groups(batch, passage_refs).items():
        objects.update(_verify_preimages(previous, storage, table, groups))
    for row in previous.objects:
        if row["id"] not in objects:
            continue
        if _object_row(row, storage) is None or (
            storage.read_blob(row["object_key"]) != previous.blobs[row["id"]]
        ):
            raise RecordError("Saved affected correction object is missing or corrupt")
        objects.remove(row["id"])
    if objects:
        raise RecordError("Affected correction evidence has no checked object")
    if storage.select(
        "SELECT basis_digest FROM active_scope WHERE scope_id = ? AND generation = ?",
        [previous.scope_id, previous.number],
    ) != [{"basis_digest": batch.expected_basis}]:
        raise RecordError("Active correction basis changed during quality")


@dataclass(frozen=True)
class PublicationIntent:
    scope_id: str
    attempt_id: str
    input_digest: str
    candidate_digest: str
    expected_basis: str
    resulting_basis: str

    @property
    def digest(self):
        return canonical_digest(vars(self))


@dataclass(frozen=True)
class PublicationOutcome:
    intent_digest: str
    state: str
    resulting_basis: str | None


def replay_corrections(
    recovered_basis: str,
    intents: tuple[PublicationIntent, ...],
    outcomes: Mapping[str, PublicationOutcome],
    apply: Callable[[PublicationIntent, str], str],
    *,
    scope_id: str,
) -> str:
    """Replay the proven committed suffix in Control's publication order.

    Outcomes supplied here must already be read and verified from Control's
    durable record store; an input alone is never authority to replay.
    Reconcile uncertain attempts before any replay. No D1 selection occurs.
    """
    committed = _committed(intents, outcomes, scope_id)
    if not committed:
        return recovered_basis
    chain = [committed[0].expected_basis, *(item.resulting_basis for item in committed)]
    if len(set(chain)) != len(chain) or recovered_basis not in chain:
        raise RecordError(
            "Recovered basis is not an unambiguous committed correction chain"
        )
    current = recovered_basis
    for intent in committed[chain.index(recovered_basis) :]:
        current = apply(intent, current)
        if current != intent.resulting_basis:
            raise RecordError(
                "Replayed correction differs from its committed resulting basis"
            )
    return current


def _committed(intents, outcomes, scope_id):
    committed, attempts = [], set()
    for intent in intents:
        if intent.scope_id != scope_id or intent.attempt_id in attempts:
            raise RecordError("Conflicting correction publication attempt")
        attempts.add(intent.attempt_id)
        outcome = outcomes.get(intent.attempt_id)
        if outcome is None or outcome.intent_digest != intent.digest:
            raise RecordError("Unresolved correction publication attempt")
        if outcome.state in ("rejected", "cancelled"):
            if outcome.resulting_basis is not None:
                raise RecordError("Uncommitted outcome claims a resulting basis")
            continue
        if (
            outcome.state != "committed"
            or outcome.resulting_basis != intent.resulting_basis
        ):
            raise RecordError("Unresolved or mismatched correction outcome")
        if committed and intent.expected_basis != committed[-1].resulting_basis:
            raise RecordError("Committed correction basis chain is broken")
        committed.append(intent)
    return committed
