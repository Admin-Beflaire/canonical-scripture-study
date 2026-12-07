"""Prepare tagged source shards, notes and exact index namespaces as D1 records."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import asdict
import json

from ...prepare.direct import DirectBuilder, ScopeInput
from ...prepare.reader_references import reader_catalogue, reader_orders
from ...prepare.records import RecordError
from .direct_shards import METHOD, POSITION_FORMAT, PreparedBook, prepare_book
from .rules import RULES
from .source import Component

_CAPS = (
    "source_context",
    "reader_reference",
    "word_exact",
    "form_exact",
    "lemma_exact",
    "grammar_exact",
)
_FAMILIES = ("word", "form", "lemma", "grammar")
_UNMAPPED = "No checked native correspondence in the admitted input"
_NO_BASE = "No base wording; attributed alternative rows are retained"


def _note_rows(book: PreparedBook):
    notes = defaultdict(list, {key: list(value) for key, value in book.notes.items()})
    for item in book.supplemental_notes:
        if not item.native_refs:
            raise RecordError("Significant variant has no checked native target")
        # Never discard a nonempty source summary merely because its text
        # matches another field. The line/column and placement are evidence.
        for native in item.native_refs:
            notes[native].append(
                {
                    "kind": "source_variant_summary",
                    **asdict(item.note),
                    "native_refs": list(item.native_refs),
                    "matches_retained_cell": item.matches_retained_cell,
                }
            )
    return notes


def _note_ranges(builder: DirectBuilder, book: PreparedBook):
    notes = _note_rows(book)
    groups = defaultdict(list)
    for locator in book.locators:
        if locator.reader_role == "native" and notes.get(locator.native_identity):
            groups[locator.chapter].append(locator.native_identity)
    result = {}
    for refs in groups.values():
        data = bytearray()
        offsets = {}
        for ref in refs:
            start = len(data)
            data.extend(
                (
                    json.dumps(
                        notes[ref],
                        ensure_ascii=False,
                        sort_keys=True,
                        separators=(",", ":"),
                    )
                    + "\n"
                ).encode("utf-8")
            )
            offsets[ref] = (start, len(data) - start)
        obj = builder.object(bytes(data), format="stepbible-notes/1")
        for ref, (start, length) in offsets.items():
            result[ref] = builder.range(obj, start, length)
    return result


def _passages(builder: DirectBuilder, book: PreparedBook):
    objects = {
        shard.chapter: builder.object(shard.body, header_length=shard.header_length)
        for shard in book.shards
    }
    native = {
        locator.native_identity: locator
        for locator in book.locators
        if locator.reader_role == "native"
    }
    notes = _note_ranges(builder, book)
    for locator in book.locators:
        whole = native[locator.native_identity]
        ref = builder.reference((locator.native_identity, 0, whole.native_length))
        mapped = builder.reference(
            (locator.native_identity, locator.mapped_start, locator.mapped_end)
        )
        common = {
            "scheme": locator.scheme,
            "reference_key": locator.reference_key,
            "piece": locator.piece,
            "reference_ordinal": locator.reference_ordinal,
            "native_order": locator.native_order,
            "native_ref_json": ref,
            "mapped_ref_json": mapped if locator.reader_role != "native" else None,
            "mapping_state": locator.mapping_state,
            "mapping_basis": locator.mapping_basis or METHOD,
        }
        # The reader-mapped part identifies its exact scalar boundaries, but
        # its serving locator opens the complete native verse and notes.
        builder.add(
            "passage",
            **common,
            role="superscription"
            if locator.reader_role == "superscription"
            else "word_lines",
            coverage_state=whole.coverage_state,
            gap_reason=_NO_BASE if whole.coverage_state == "partial" else None,
            **builder.range(
                objects[whole.chapter], whole.byte_start, whole.byte_length
            ),
        )
        note = notes.get(locator.native_identity)
        builder.add(
            "passage",
            **common,
            role="notes",
            coverage_state="available" if note else "known_empty",
            **(note or {}),
        )


def _explicit_gaps(builder, book, scheme):
    for gap in book.reader_gaps:
        for role in (
            "superscription" if gap.role == "superscription" else "word_lines",
            "notes",
        ):
            builder.add(
                "passage",
                scheme=scheme,
                reference_key=gap.reference,
                role=role,
                piece=gap.piece,
                reference_ordinal=reader_orders()[gap.reference],
                native_order=reader_orders()[gap.reference],
                mapping_state=gap.state,
                mapping_basis=gap.basis,
                coverage_state="missing" if gap.state == "missing" else "unresolved",
                gap_reason=gap.reason,
            )


def _missing_references(builder: DirectBuilder, book: PreparedBook, scheme: str):
    pieces = defaultdict(int)
    for item in book.locators:
        if item.scheme == scheme:
            pieces[item.reference_key] = max(pieces[item.reference_key], item.piece + 1)
    for gap in book.reader_gaps:
        pieces[gap.reference] = max(pieces[gap.reference], gap.piece + 1)
    for ref in book.unresolved_reader_refs:
        for role in ("word_lines", "notes"):
            builder.add(
                "passage",
                scheme=scheme,
                reference_key=ref,
                role=role,
                piece=pieces[ref],
                reference_ordinal=reader_orders()[ref],
                native_order=reader_orders()[ref],
                mapping_state="unresolved",
                mapping_basis=METHOD,
                coverage_state="unresolved",
                gap_reason=_UNMAPPED,
            )


def _namespace(component, family, language, book, component_id):
    rule = RULES[component.source.language]
    incomplete = book.missing_analyses and family != "word"
    return {
        "family": family,
        "language": language,
        "method_version": METHOD,
        "qualifier_kind": "base",
        "qualifier_id": "",
        "state": "partial" if incomplete else "available",
        "gap_reason": "One or more base tokens lack source analysis"
        if incomplete
        else None,
        "extent": {"book": book.book},
        "normalization_rule": rule.normalization_rule
        if family in ("word", "form")
        else "source-exact/1",
        "tokenizer_version": rule.tokenizer_version,
        "analysis_basis": component.analysis_revision_id
        if family != "word"
        else component.revision_id,
        "index_encoding": POSITION_FORMAT,
        "component_ids": [component_id],
    }


def _index(builder: DirectBuilder, book: PreparedBook, component: Component):
    languages = {component.source.language}
    if component.source.language == "hebrew":
        languages.add("aramaic")
    namespaces = [
        _namespace(component, family, language, book, builder.source.component_id)
        for language in sorted(languages)
        for family in _FAMILIES
    ]
    for page in book.keys:
        builder.add(
            "exact_key",
            family=page.family,
            language=page.language,
            key=page.key,
            method_version=METHOD,
            qualifier_kind="base",
            qualifier_id="",
            ordinal=page.ordinal,
            kind="positions",
            coverage_state="available",
            positions=page.positions,
            hit_count=page.hit_count,
        )
    return namespaces


def tagged_candidate(
    data: bytes, component: Component, book_id: str, source: ScopeInput, storage=None
):
    if (source.revision, source.coordinate, source.format) != (
        component.revision_id,
        component.coordinate_version,
        METHOD,
    ):
        raise RecordError("Direct scope does not match the reviewed tagged component")
    return candidate_from_book(
        prepare_book(data, component, book_id), component, source, storage
    )


def candidate_from_book(
    book: PreparedBook, component: Component, source: ScopeInput, storage=None
):
    if (book.revision, source.revision, source.coordinate, source.format) != (
        component.revision_id,
        component.revision_id,
        component.coordinate_version,
        METHOD,
    ):
        raise RecordError("Prepared book does not match the direct scope basis")
    book_id = book.book
    builder = DirectBuilder(source, storage)
    catalogue, info = reader_catalogue(book_id)
    scheme = catalogue["reader_scheme_version"]
    _passages(builder, book)
    _explicit_gaps(builder, book, scheme)
    _missing_references(builder, book, scheme)
    namespaces = _index(builder, book, component)
    # Native scope is complete as supplied; reader correspondence coverage is
    # declared independently, not inferred from the presence of a word row.
    reference_gaps = bool(book.unresolved_reader_refs or book.reader_gaps)
    for alias in {info["book_id"], *info["aliases"], book_id}:
        builder.route(
            scheme,
            alias,
            "partial" if reference_gaps else "available",
            _UNMAPPED if reference_gaps else None,
        )
    builder.route(component.coordinate_version, book_id, "available")
    incomplete = reference_gaps or book.missing_analyses
    return builder.finish(
        reader_scheme=scheme,
        capabilities=_CAPS,
        coverage={
            "reference": {
                "state": "partial" if reference_gaps else "available"
            },
            "exact_keys": namespaces,
            "input_audit": book.audit,
        },
        state="partial" if incomplete else "available",
        reason="Explicit reference or source-analysis gaps" if incomplete else None,
    )
