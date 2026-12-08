"""Shared construction of immutable direct serving records.

Source adapters supply their own wording, coordinate boundaries and coverage.
This module owns only the common target record shape and identities.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
import hashlib

from css_shared import dependency_id

from ..executor.scope_candidate import ScopeCandidate
from .evidence import canonical_digest
from .records import RecordError


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def native_reference(revision: str, coordinate: str, segments) -> dict:
    return {
        "schema_version": "native-reference/1",
        "source_revision_id": revision,
        "coordinate_version": coordinate,
        "segments": [
            {"unit_id": unit, "start": start, "end": end}
            for unit, start, end in segments
        ],
    }


@dataclass(frozen=True)
class ScopeInput:
    """Exact already-authorized component and candidate extent.

    The caller must resolve these from the registered scope and checked job;
    the builder never grants admission or chooses a publication generation.
    """

    scope_id: str
    generation: int
    component_id: str
    revision: str
    coordinate: str
    format: str
    input_method_digest: str
    expected_basis: str | None
    extent_order: int = 0


class DirectBuilder:
    def __init__(self, source: ScopeInput, storage=None):
        self.source = source
        self.storage = storage
        self.records: dict[str, list[dict]] = defaultdict(list)
        self.objects: dict[str, dict] = {}
        self.blobs: dict[str, bytes] = {}

    def reference(self, *segments) -> dict:
        return native_reference(self.source.revision, self.source.coordinate, segments)

    def identity(self, row: dict) -> str:
        # A generation is a selection mechanism, not the identity of unchanged evidence.
        value = {
            k: v.hex() if isinstance(v, bytes) else v
            for k, v in row.items()
            if k not in ("generation", "dependency_id")
        }
        return dependency_id(
            {
                "source_revision_id": self.source.revision,
                "coordinate_version": self.source.coordinate,
                "format": self.source.format,
                "input_method_digest": self.source.input_method_digest,
                "record_digest": canonical_digest(value),
            }
        )

    def add(self, table: str, **fields) -> dict:
        row = {
            "scope_id": self.source.scope_id,
            "generation": self.source.generation,
            **fields,
        }
        if table not in ("book_route", "package_entry", "unit_text_range"):
            row["component_id"] = self.source.component_id
        if table not in ("package_entry", "unit_text_range"):
            row["dependency_id"] = self.identity(row)
        self.records[table].append(row)
        return row

    def _object_identity(self, base):
        if self.storage is None:
            return base
        for identity in (base, canonical_digest([base, self.source.generation])):
            rows = self.storage.select(
                "SELECT state FROM object WHERE id = ?", [identity]
            )
            if not rows or rows == [{"state": "available"}]:
                return identity
        raise RecordError(
            "Immutable object identities exhausted; prepare a new staged generation"
        )

    def object(
        self, data: bytes, *, format: str | None = None, header_length=None
    ) -> str:
        sha = digest(data)
        base = canonical_digest(
            [
                self.source.scope_id,
                self.source.component_id,
                self.source.input_method_digest,
                format or self.source.format,
                sha,
            ]
        )
        # A deleting/retired key must never be recreated. The deterministic
        # generation fallback is usable only if it too is not retired.
        identity = self._object_identity(base)
        key = f"direct/{identity}/{sha}/body"
        row = {
            "id": identity,
            "scope_id": self.source.scope_id,
            "component_id": self.source.component_id,
            "object_key": key,
            "byte_count": len(data),
            "sha256": sha,
            "format": format or self.source.format,
            "input_method_digest": self.source.input_method_digest,
            "header_length": header_length,
            "header_digest": digest(data[:header_length]) if header_length else None,
            "state": "available",
        }
        if not data:
            raise RecordError("Empty content is coverage, not a serving object")
        self.objects[identity] = row
        self.blobs[identity] = data
        return identity

    def range(self, identity: str, start: int, length: int) -> dict:
        data = self.blobs[identity]
        if start < 0 or length <= 0 or start + length > len(data):
            raise RecordError("Direct evidence range is outside its object")
        part = data[start : start + length]
        try:
            part.decode("utf-8")
        except UnicodeError as error:
            raise RecordError("Evidence range cuts a UTF-8 scalar") from error
        return {
            "object_id": identity,
            "byte_start": start,
            "byte_length": length,
            "sha256": digest(part),
        }

    def route(self, scheme: str, alias: str, state: str, reason=None) -> None:
        self.add(
            "book_route",
            scheme=scheme,
            book_alias=alias,
            coverage_state=state,
            gap_reason=reason,
        )

    def finish(
        self,
        *,
        reader_scheme=None,
        capabilities=(),
        coverage=None,
        state="available",
        reason=None,
    ) -> ScopeCandidate:
        source = self.source
        return ScopeCandidate(
            expected_scope_basis=source.expected_basis,
            generation={
                "scope_id": source.scope_id,
                "generation": source.generation,
                "component_id": source.component_id,
                "reader_scheme_version": reader_scheme,
                "coordinate_version": source.coordinate,
                "format": source.format,
                "capabilities_json": list(capabilities),
                "coverage_json": coverage or {},
                "coverage_state": state,
                "gap_reason": reason,
                "extent_order": source.extent_order,
            },
            records={table: tuple(rows) for table, rows in self.records.items()},
            objects=tuple(self.objects.values()),
            blobs=self.blobs,
        )
