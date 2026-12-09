"""Stage a bounded, checked target candidate without selecting evidence.

The existing runner supplies the D1 and immutable R2 storage operations.
Control registers the source, admitted components and scope, and owns the
publication transaction. The candidate must be rebuilt from the exact input
for the separate quality step; a successful stage is not a quality receipt.
"""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
import re
from typing import Any, Mapping

from ..prepare.evidence import canonical_digest
from ..prepare.records import RecordError
from ..validate.direct import check_position_pages, check_ranges

# The insertion order follows the target's foreign keys. These are the only
# generation-owned tables that Preparation may write.
KEYS = {
    "scope_generation": ("scope_id", "generation"),
    "book_route": ("scheme", "book_alias", "scope_id", "generation"),
    "literary_unit": ("scope_id", "generation", "unit_key"),
    "passage": (
        "scope_id",
        "generation",
        "scheme",
        "reference_key",
        "role",
        "unit_key",
        "piece",
    ),
    "exact_key": (
        "scope_id",
        "generation",
        "family",
        "language",
        "key",
        "method_version",
        "ordinal",
    ),
    "scope_package": ("scope_id", "generation"),
    "package_entry": ("scope_id", "generation", "ordinal"),
    "scope_statement": ("scope_id", "generation"),
    "unit_text_range": (
        "scope_id",
        "generation",
        "unit_key",
        "span_piece",
        "span_dependency_id",
        "target_scope_id",
        "target_generation",
        "target_basis_digest",
        "range_piece",
    ),
}
_IDENTIFIER = re.compile(r"[a-z][a-z0-9_]*")
_DIGEST = re.compile(r"[a-f0-9]{64}")
_DEFAULTS = {"unit_key": "", "extent_order": 0}
# Bounded transport, not a measured serving page size. A BLOB read is hex
# encoded by SQL, so even 100 maximum-size position pages fit the response.
_READ_ROWS = 100
_BATCH_ROWS = 100
_BATCH_BYTES = 2_000_000


def _digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _jsonable(row: Mapping[str, Any]) -> dict[str, Any]:
    return {
        key: {"blob_hex": value.hex()} if isinstance(value, bytes) else value
        for key, value in row.items()
    }


def _row_key(table: str, row: Mapping[str, Any]) -> tuple:
    try:
        return tuple(row.get(key, _DEFAULTS.get(key)) for key in KEYS[table])
    except KeyError:
        raise RecordError("Unknown candidate table") from None


def _same(expected: Mapping, actual: Mapping) -> bool:
    # SQL defaults and nullable columns may be omitted by a builder.
    return all(
        expected.get(key, _DEFAULTS.get(key)) == actual.get(key, _DEFAULTS.get(key))
        for key in expected.keys() | actual.keys()
    )


@dataclass(frozen=True)
class ScopeCandidate:
    """Complete proposed generation and its immutable source objects."""

    expected_scope_basis: str | None
    generation: dict[str, Any]
    records: Mapping[str, tuple[dict[str, Any], ...]]
    objects: tuple[dict[str, Any], ...]
    blobs: Mapping[str, bytes]

    @property
    def scope_id(self) -> str:
        return self.generation["scope_id"]

    @property
    def number(self) -> int:
        return self.generation["generation"]

    @property
    def basis(self) -> str:
        return canonical_digest(
            {
                "generation": self.generation,
                "records": {
                    table: [
                        _jsonable(row)
                        for row in sorted(rows, key=lambda r: _row_key(table, r))
                    ]
                    for table, rows in self.records.items()
                },
                "objects": sorted(self.objects, key=lambda row: row["id"]),
            }
        )

    def rows(self, table: str) -> tuple[dict[str, Any], ...]:
        if table == "scope_generation":
            return ({**self.generation, "basis_digest": self.basis},)
        return self.records.get(table, ())

    def validate(self) -> None:
        if (
            self.expected_scope_basis is not None
            and not _DIGEST.fullmatch(self.expected_scope_basis)
            or type(self.number) is not int
            or self.number < 1
            or self.generation.keys()
            & {"basis_digest", "quality_receipt", "command_scope_receipt"}
            or set(self.records) - (KEYS.keys() - {"scope_generation"})
        ):
            raise RecordError("Invalid candidate generation or basis")
        for table in self.records:
            self._validate_rows(table)
        self._validate_objects()

    def _validate_rows(self, table: str) -> None:
        rows = self.records[table]
        keys = [_row_key(table, row) for row in rows]
        if len(set(keys)) != len(keys) or any(
            row.get("scope_id") != self.scope_id
            or row.get("generation") != self.number
            or any(key is None for key in _row_key(table, row))
            for row in rows
        ):
            raise RecordError("Candidate rows do not belong to one generation")

    def _validate_objects(self) -> None:
        ids = {row["id"] for row in self.objects}
        if (
            len(ids) != len(self.objects)
            or ids != self.blobs.keys()
            or len({row["object_key"] for row in self.objects}) != len(ids)
        ):
            raise RecordError("Candidate object inventory is incomplete")
        for row in self.objects:
            data = self.blobs[row["id"]]
            header = row.get("header_length")
            if (
                row["scope_id"] != self.scope_id
                or row.get("state", "available") != "available"
                or row.get("retire_after") is not None
                or len(data) != row["byte_count"]
                or _digest(data) != row["sha256"]
                or (header is None) != (row.get("header_digest") is None)
                or (
                    header is not None
                    and (
                        not 0 < header <= len(data)
                        or _digest(data[:header]) != row["header_digest"]
                    )
                )
            ):
                raise RecordError("Candidate object or header differs from its bytes")


# Repeat the expected active basis and admission guard on the actual D1 insert.
# A stale or now-active candidate must not write even if the earlier read passed.
_GATE = """
EXISTS (
    SELECT 1 FROM scope s
    JOIN eligible_component c ON c.source_id = s.source_id AND c.id = ?
    LEFT JOIN scope_generation a ON a.scope_id = s.id
        AND a.generation = s.active_generation
    WHERE s.id = ? AND s.withdrawn = 0 AND s.active_generation IS NOT ?
        AND a.basis_digest IS ?
        AND NOT EXISTS (SELECT 1 FROM control_generation_retirement r WHERE r.scope_id = s.id AND r.generation = ? AND r.retired = 1)
)
"""


def _gate_args(candidate: ScopeCandidate, component_id: str | None = None) -> list:
    return [
        component_id or candidate.generation["component_id"],
        candidate.scope_id,
        candidate.number,
        candidate.expected_scope_basis,
        candidate.number,
    ]


def _assert_gate(candidate: ScopeCandidate, storage) -> None:
    result = storage.select(f"SELECT {_GATE} AS allowed", _gate_args(candidate))
    if result != [{"allowed": 1}]:
        raise RecordError("Candidate scope basis or admission is no longer current")


def _parameter(key: str, value: Any) -> tuple[str, Any]:
    if isinstance(value, bytes):
        # REST parameters do not expose ArrayBuffer. Bind a hex string rather
        # than interpolating a large BLOB literal into SQL.
        return "unhex(?)", value.hex()
    if key.endswith("_json") and value is not None:
        value = json.dumps(
            value, ensure_ascii=False, sort_keys=True, separators=(",", ":")
        )
    return "?", value


def _insert(table: str, row: dict, candidate: ScopeCandidate, basis: str) -> tuple:
    if table not in KEYS and table != "object":
        raise RecordError("Preparation cannot write that table")
    if any(not _IDENTIFIER.fullmatch(key) for key in row):
        raise RecordError("Invalid candidate column")
    markers, values = zip(*(_parameter(k, v) for k, v in row.items()), strict=True)
    guard = _GATE
    component = None if table == "unit_text_range" else row.get("component_id")
    args = _gate_args(candidate, component)
    if table != "scope_generation":
        guard += """
        AND EXISTS (SELECT 1 FROM scope_generation g
          WHERE g.scope_id = ? AND g.generation = ? AND g.basis_digest = ?
            AND g.quality_receipt IS NULL AND g.command_scope_receipt IS NULL)
        """
        args.extend([candidate.scope_id, candidate.number, basis])
    return (
        f"INSERT INTO {table} ({', '.join(row)}) SELECT {', '.join(markers)} WHERE {guard}",
        [*values, *args],
    )


def _projection(table):
    # Hex projection avoids depending on a provider-specific BLOB JSON shape.
    if table == "exact_key":
        return "*, CASE WHEN positions IS NULL THEN NULL ELSE hex(positions) END AS position_hex"
    return "*"


def _decode_saved(table, row):
    if table == "exact_key":
        value = row.pop("position_hex")
        row["positions"] = None if value is None else bytes.fromhex(value)
    return row


def _saved_rows(
    table: str, candidate: ScopeCandidate, storage, *, filter_sql="", filter_params=()
):
    projection = _projection(table)
    order = ", ".join(KEYS[table])
    offset = 0
    while True:
        page = storage.select(
            f"SELECT {projection} FROM {table} WHERE scope_id = ? AND generation = ? "
            f"{filter_sql} ORDER BY {order} LIMIT ? OFFSET ?",
            [candidate.scope_id, candidate.number, *filter_params, _READ_ROWS, offset],
        )
        for row in page:
            yield _decode_saved(table, row)
        if len(page) < _READ_ROWS:
            return
        offset += len(page)


def _missing(table: str, candidate: ScopeCandidate, storage) -> list[dict]:
    expected = {_row_key(table, row): row for row in candidate.rows(table)}
    for row in _saved_rows(table, candidate, storage):
        wanted = expected.pop(_row_key(table, row), None)
        if wanted is None or not _same(wanted, row):
            raise RecordError("Saved candidate rows differ from expected evidence")
    return list(expected.values())


def _object_row(row: dict, storage) -> dict | None:
    found = storage.select(
        "SELECT * FROM object WHERE id = ? OR object_key = ? LIMIT 2",
        [row["id"], row["object_key"]],
    )
    if not found:
        return None
    if len(found) != 1 or not _same(row, found[0]):
        raise RecordError(
            "Object identity unavailable or different; use a fresh immutable key"
        )
    return found[0]


def save_object_bytes(row, data, storage, recheck) -> bool:
    """Verify registered bytes without writing; create only unregistered objects."""
    recheck()
    new = _object_row(row, storage) is None
    if new:
        storage.put_blob(row["object_key"], data)
    try:
        saved = storage.read_blob(row["object_key"])
    except KeyError as error:
        raise RecordError("Saved object is missing; never recreate its key") from error
    if saved != data:
        raise RecordError("Saved object differs from candidate")
    return new


def _write_batches(statements, storage, recheck) -> None:
    batch = []
    size = 0
    for sql, params in statements:
        length = len(json.dumps([sql, params], ensure_ascii=True).encode())
        if length > _BATCH_BYTES:
            raise RecordError("Candidate statement exceeds transport limit")
        if batch and (len(batch) == _BATCH_ROWS or size + length > _BATCH_BYTES):
            recheck()
            storage.write_rows(batch)
            batch, size = [], 0
        batch.append((sql, params))
        size += length
    if batch:
        recheck()
        storage.write_rows(batch)


def _stage_objects(candidate: ScopeCandidate, storage, recheck, basis: str) -> None:
    statements = []
    for row in candidate.objects:
        data = candidate.blobs[row["id"]]
        if save_object_bytes(row, data, storage, recheck):
            statements.append(_insert("object", row, candidate, basis))
    _write_batches(statements, storage, recheck)


def stage_candidate(candidate: ScopeCandidate, storage, recheck) -> str:
    """Resume exact inactive rows; never modify a selected generation.

    An interruption can leave staged rows and immutable objects, never a
    success receipt. Rebuilding the same candidate resumes verified work.
    """
    candidate.validate()
    check_position_pages(candidate)
    check_ranges(candidate, lambda identity: _external_object(storage, identity))
    _assert_gate(candidate, storage)
    basis = candidate.basis
    missing = _missing("scope_generation", candidate, storage)
    _write_batches(
        (_insert("scope_generation", row, candidate, basis) for row in missing),
        storage,
        recheck,
    )
    _stage_objects(candidate, storage, recheck, basis)
    for table in KEYS:
        if table == "scope_generation":
            continue
        missing = _missing(table, candidate, storage)
        _write_batches(
            (_insert(table, row, candidate, basis) for row in missing),
            storage,
            recheck,
        )
    verify_candidate(candidate, storage)
    return basis


def verify_saved_records(expected: ScopeCandidate, storage) -> None:
    """Independently compare the exact candidate D1 record inventory."""
    _assert_gate(expected, storage)
    for table in KEYS:
        if _missing(table, expected, storage):
            raise RecordError("Saved candidate is incomplete")


def verify_saved_objects(expected: ScopeCandidate, storage) -> None:
    """Independently read back immutable serving bytes and headers."""
    expected._validate_objects()
    for row in expected.objects:
        if _object_row(row, storage) is None or (
            storage.read_blob(row["object_key"]) != expected.blobs[row["id"]]
        ):
            raise RecordError("Saved object is missing or corrupt")


def _external_object(storage, identity):
    rows = storage.select(
        "SELECT o.object_key, o.byte_count, o.sha256, o.header_length, o.header_digest "
        "FROM object o JOIN eligible_component c ON c.id = o.component_id "
        "WHERE o.id = ? AND o.state = 'available'",
        [identity],
    )
    if len(rows) != 1:
        raise RecordError("Referenced object is not available")
    row = rows[0]
    data = storage.read_blob(row["object_key"])
    if len(data) != row["byte_count"] or _digest(data) != row["sha256"]:
        raise RecordError("Referenced object bytes differ from registration")
    length = row["header_length"]
    if length is not None and _digest(data[:length]) != row["header_digest"]:
        raise RecordError("Referenced object header differs from registration")
    return data


def verify_candidate(expected: ScopeCandidate, storage) -> None:
    """Compose the independent checks over the independently rebuilt candidate."""
    expected.validate()
    _assert_gate(expected, storage)
    verify_saved_records(expected, storage)
    verify_saved_objects(expected, storage)
    check_position_pages(expected)
    check_ranges(expected, lambda identity: _external_object(storage, identity))
    _assert_gate(expected, storage)
