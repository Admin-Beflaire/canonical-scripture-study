"""Independent literary assertions and checked target range projections.

Assertions retain their own source identity, order, relationships and evidence.
Projection reads already prepared target locators; adding a unit never rewrites
a target text or occurrence index.
"""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
from functools import cache

from .direct import DirectBuilder
from .direct_entries import json_line
from .evidence import canonical_digest
from .reader_references import reader_orders
from .records import RecordError


@dataclass(frozen=True)
class TargetSpan:
    scheme: str
    book: str
    first: str
    last: str
    role: str
    basis: str
    source_id: str | None = None

    def ordinals(self):
        if self.scheme != "nrsva/1":
            raise RecordError(
                "An independent reader assertion needs a checked catalogue"
            )
        orders = reader_orders()
        if (
            self.first not in orders
            or self.last not in orders
            or not self.first.startswith(self.book + ".")
            or not self.last.startswith(self.book + ".")
            or orders[self.first] > orders[self.last]
            or not self.basis
            or not self.role
        ):
            raise RecordError("Invalid literary span endpoints or attribution")
        return orders[self.first], orders[self.last]


def _assertion(builder, assertion):
    required = {
        "unit_key",
        "kind",
        "direction",
        "level",
        "basis",
        "uncertainty",
        "spans",
        "links",
    }
    if (
        set(assertion) != required
        or not assertion["unit_key"]
        or not assertion["basis"]
        or not assertion["spans"]
        or not assertion["uncertainty"]
    ):
        raise RecordError("Incomplete attributed literary assertion")
    data = json_line(assertion)
    identity = builder.object(data)
    ref = builder.reference((assertion["unit_key"], 0, len(data.decode("utf-8"))))
    key = assertion["unit_key"]
    builder.add(
        "literary_unit",
        unit_key=key,
        native_ref_json=ref,
        kind=assertion["kind"],
        direction=assertion["direction"],
        level=assertion["level"],
        basis_json=assertion["basis"],
        mapping_state="exact",
        uncertainty=assertion["uncertainty"],
        coverage_state="available",
        **builder.range(identity, 0, len(data)),
    )
    return ref


def _span(builder, unit_key, ref, piece, span):
    first, last = span.ordinals()
    return builder.add(
        "passage",
        scheme=builder.source.coordinate,
        reference_key=unit_key,
        role="unit_span",
        unit_key=unit_key,
        piece=piece,
        native_ref_json=ref,
        mapping_state="exact",
        mapping_basis=span.basis,
        coverage_state="available",
        target_scheme=span.scheme,
        target_book=span.book,
        target_start=span.first,
        target_end=span.last,
        target_start_ordinal=first,
        target_end_ordinal=last,
        target_source_id=span.source_id,
        participant_role=span.role,
    )


def _links(builder, unit_key, ref, links):
    orders = reader_orders()
    for piece, key in enumerate(links):
        if key not in orders:
            raise RecordError("Literary link is outside the checked catalogue")
        builder.add(
            "passage",
            scheme="nrsva/1",
            reference_key=key,
            role="unit_link",
            unit_key=unit_key,
            piece=piece,
            reference_ordinal=orders[key],
            native_order=piece,
            native_ref_json=ref,
            mapping_state="exact",
            mapping_basis=builder.source.format,
            coverage_state="available",
        )


def _targets(storage, span):
    return storage.select(
        "SELECT DISTINCT g.scope_id, g.generation, g.basis_digest, g.component_id "
        "FROM active_scope g JOIN book_route b ON b.scope_id = g.scope_id AND b.generation = g.generation "
        "JOIN source s ON s.id = g.source_id "
        "WHERE b.scheme = ? AND b.book_alias = ? AND (? IS NULL OR g.source_id = ?) "
        "AND s.kind IN ('bible', 'translation') ORDER BY g.scope_id",
        [span.scheme, span.book, span.source_id, span.source_id],
    )


def _target_rows(storage, target, span):
    first, last = span.ordinals()
    return storage.select(
        "SELECT p.*, o.object_key, o.byte_count, o.header_length, o.sha256 AS object_sha "
        "FROM active_passage p LEFT JOIN object o ON o.id = p.object_id "
        "WHERE p.scope_id = ? AND p.generation = ? AND p.scheme = ? "
        "AND p.reference_ordinal BETWEEN ? AND ? AND p.role IN ('word_lines', 'superscription', 'body') "
        "ORDER BY p.native_order, p.piece",
        [target["scope_id"], target["generation"], span.scheme, first, last],
    )


def _gap(component, reason):
    return {
        "component_id": component,
        "mapping_state": "unresolved",
        "mapping_basis": reason,
        "coverage_state": "unresolved",
        "gap_reason": reason,
    }


def _verified_range(row, storage, cache):
    identity = row["object_id"]
    if identity not in cache:
        data = storage.read_blob(row["object_key"])
        if (
            len(data) != row["byte_count"]
            or hashlib.sha256(data).hexdigest() != row["object_sha"]
        ):
            raise RecordError(
                "Literary target object differs from checked registration"
            )
        cache[identity] = data
    data = cache[identity]
    start, length = row["byte_start"], row["byte_length"]
    body = data[start : start + length]
    if len(body) != length or hashlib.sha256(body).hexdigest() != row["sha256"]:
        raise RecordError("Literary target range differs from checked registration")
    return {
        "component_id": row["component_id"],
        "native_ref_json": row["native_ref_json"],
        "mapping_state": row["mapping_state"],
        "mapping_basis": row["mapping_basis"],
        "coverage_state": "available",
        "object_id": identity,
        "byte_start": start,
        "byte_length": length,
        "sha256": row["sha256"],
    }


def _can_merge(left, right):
    if left.get("object_id") is None or right.get("object_id") != left["object_id"]:
        return False
    return (
        left["byte_start"] + left["byte_length"] == right["byte_start"]
        and left["component_id"] == right["component_id"]
        and left["mapping_state"] == right["mapping_state"] == "exact"
        and left["mapping_basis"] == right["mapping_basis"]
        and left["native_ref_json"]["source_revision_id"]
        == right["native_ref_json"]["source_revision_id"]
        and left["native_ref_json"]["coordinate_version"]
        == right["native_ref_json"]["coordinate_version"]
    )


def _merge(left, right, data):
    length = left["byte_length"] + right["byte_length"]
    start = left["byte_start"]
    return {
        **left,
        "byte_length": length,
        "sha256": hashlib.sha256(data[start : start + length]).hexdigest(),
        "native_ref_json": {
            **left["native_ref_json"],
            "segments": left["native_ref_json"]["segments"]
            + right["native_ref_json"]["segments"],
        },
    }


def project_ranges(storage, target, span):
    """Coalesce contiguous verified whole native ranges; do not fabricate part ranges."""
    rows = _target_rows(storage, target, span)
    first, last = span.ordinals()
    if {row["reference_ordinal"] for row in rows} != set(range(first, last + 1)):
        return [
            _gap(
                target["component_id"], "Target does not cover every asserted reference"
            )
        ]
    result, cache, seen = [], {}, set()
    for row in rows:
        if row["coverage_state"] != "available" or not row["object_id"]:
            return [
                _gap(target["component_id"], "Target reference is not fully available")
            ]
        if row["mapped_ref_json"] not in (None, row["native_ref_json"]):
            return [
                _gap(
                    target["component_id"],
                    "Checked part needs an exact part-byte locator",
                )
            ]
        current = _verified_range(row, storage, cache)
        key = canonical_digest(current)
        if key in seen:
            continue
        seen.add(key)
        if result and _can_merge(result[-1], current):
            result[-1] = _merge(result[-1], current, cache[current["object_id"]])
        else:
            result.append(current)
    return result or [_gap(target["component_id"], "No verified target ranges")]


def _project(builder, assertion, span, storage):
    for target in _targets(storage, span):
        ranges = project_ranges(storage, target, span)
        for ordinal, row in enumerate(ranges):
            fields = {
                "unit_key": assertion["unit_key"],
                "span_piece": assertion["piece"],
                "span_dependency_id": assertion["dependency_id"],
                "target_scope_id": target["scope_id"],
                "target_generation": target["generation"],
                "target_basis_digest": target["basis_digest"],
                "range_piece": ordinal,
                "range_count": len(ranges),
                **row,
            }
            builder.add(
                "unit_text_range", **fields, dependency_id=builder.identity(fields)
            )


@cache
def _reader_keys():
    return tuple(reader_orders())


_CONNECTIONS = {"quotation", "allusion", "parallel", "cross_reference"}


def _connection_links(assertion, spans):
    """Index all covered endpoints; retain the original assertion and ordered spans."""
    links = assertion["links"]
    if len(set(links)) != len(links):
        raise RecordError("Repeated literary reference link")
    if assertion["kind"] not in _CONNECTIONS:
        return links
    intervals = [span.ordinals() for span in spans]
    return list(
        dict.fromkeys(
            [
                *links,
                *(
                    key
                    for first, last in intervals
                    for key in _reader_keys()[first : last + 1]
                ),
            ]
        )
    )


def literary_candidate(source, assertions, storage):
    builder = DirectBuilder(source, storage)
    seen = set()
    for assertion in assertions:
        key = assertion["unit_key"]
        if key in seen:
            raise RecordError("Duplicate literary assertion")
        seen.add(key)
        ref = _assertion(builder, assertion)
        spans = [TargetSpan(**item) for item in assertion["spans"]]
        _links(builder, key, ref, _connection_links(assertion, spans))
        for piece, span in enumerate(spans):
            row = _span(builder, key, ref, piece, span)
            _project(builder, row, span, storage)
    if not seen:
        raise RecordError("Literary scope has no attributed assertions")
    for book in sorted({span["book"] for item in assertions for span in item["spans"]}):
        builder.route("nrsva/1", book, "available")
    return builder.finish(reader_scheme="nrsva/1", capabilities=("literary_context",))
