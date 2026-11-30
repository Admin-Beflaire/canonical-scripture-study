"""Prepare checked reader references from the reviewed edition book map."""

import hashlib

from ...prepare.evidence import NativeText, OutputBasis, SourceIdentity, SpanSpec
from ...prepare.reader_references import (
    READER_REFERENCE,
    build_reader_output,
    chapter_anchors,
    reader_catalogue,
)
from ...prepare.records import ReaderBoundaryError, RecordError, RecordSet
from ...validation import SCHEMAS
from .book import Book

METHOD = "lxx-editions-reader/1"
GAPS = {"missing", "ambiguous", "unresolved"}


def _checked_catalogue(book: Book) -> list[str]:
    mapping = book.metadata["reader_map"]["catalogue"]
    catalogue, entry = reader_catalogue(book.metadata["book"])
    path = SCHEMAS / "reader-references/nrsva-1.json"
    if (
        mapping["version"] != catalogue["reader_scheme_version"]
        or mapping["sha256"] != hashlib.sha256(path.read_bytes()).hexdigest()
    ):
        raise RecordError("Edition reader map uses a different catalogue revision")
    return [ref for chapter in chapter_anchors(entry) for ref in chapter]


def _baseline(book: Book, anchors: list[str], links: list[dict]) -> dict[str, dict]:
    indices = {ref: index for index, ref in enumerate(anchors)}
    own_verses = dict(book.text.units)
    explicit = {link["reader_ref"] for link in links}
    result = {}
    for entry in book.metadata["reader_map"]["ranges"]:
        if book.base_stream not in entry["stream_keys"]:
            continue
        first, last = indices[entry["first"]], indices[entry["last"]]
        if first > last or not entry["evidence"]:
            raise RecordError("Invalid checked edition range")
        for ref in anchors[first : last + 1]:
            if ref in explicit or ref in result or ref not in own_verses:
                raise RecordError(
                    "Edition reader range is overlapping or has no native verse"
                )
            result[ref] = entry
    return result


def _segments(book: Book, spans: list[dict]) -> tuple[tuple[str, int, int], ...]:
    segments = []
    for span in spans:
        native = span["native_ref"]
        first = book.word_spans[(book.base_stream, span["first_word_id"])]
        last = book.word_spans[(book.base_stream, span["last_word_id"])]
        if first[0] != native or last[0] != native or first[1] >= last[2]:
            raise RecordError("Edition reader link has inconsistent word boundaries")
        segments.append((native, first[1], last[2]))
    return tuple(segments)


def _link_records(
    book: Book, links: list[dict], selected: set[str], final: bool
) -> tuple[list[SpanSpec], list[dict]]:
    specs, records = [], []
    for entry in links:
        ref, role, status = (entry[key] for key in ("reader_ref", "role", "status"))
        ranges = _segments(book, entry["spans"])
        gap = status in GAPS
        if (
            not entry["evidence"]
            or gap == bool(ranges)
            or (gap and not entry.get("reason"))
        ):
            raise RecordError("Edition reader link has no checked scope or reason")
        scope = {unit for unit, _, _ in ranges}
        if (scope and not scope & selected) or (gap and not final):
            continue
        if not scope.issubset(selected):
            raise ReaderBoundaryError(ref)
        key = f"{ref}:{role}"
        if ranges:
            specs.append(SpanSpec(key, role, ref, ranges, "extracted", entry))
        records.append(
            {
                "key": key,
                "has_span": bool(ranges),
                "reader_ref": ref,
                "role": role,
                "ordinal": 0,
                "status": status,
                "basis_json": entry,
                "gap_reason": entry.get("reason"),
            }
        )
    return specs, records


def prepare_reader(
    identity: SourceIdentity,
    book: Book,
    selected: NativeText,
    source_basis: str,
    native_scheme: str,
) -> RecordSet:
    anchors = _checked_catalogue(book)
    anchor_set = set(anchors)
    mapping = book.metadata["reader_map"]
    links = [
        link for link in mapping["links"] if link["stream_key"] == book.base_stream
    ]
    keys = {(link["reader_ref"], link["role"]) for link in links}
    if len(keys) != len(links) or any(ref not in anchor_set for ref, _ in keys):
        raise RecordError("Edition reader links overlap or fall outside the catalogue")
    baseline = _baseline(book, anchors, links)
    units = [unit for unit, _ in selected.units]
    spans, records = _link_records(
        book,
        links,
        set(units),
        book.text.units[-1][0] in units,
    )
    checked = []
    for ref in units:
        if ref in baseline:
            code, chapter, verse = ref.split(".")
            checked.append((code, int(chapter), int(verse)))
    if not checked and not records:
        raise RecordError("Edition reader unit has no checked correspondences")
    basis = OutputBasis(
        READER_REFERENCE,
        (identity.revision.id,),
        METHOD,
        {
            "reader_scheme_version": mapping["catalogue"]["version"],
            "source_basis": source_basis,
        },
        {"coordinate_version": selected.coordinate_version, "unit_ids": units},
    )
    return build_reader_output(
        identity,
        selected,
        basis,
        spans,
        checked,
        records,
        native_scheme=native_scheme,
        base_evidence={
            "stream_key": book.base_stream,
            "ranges": list(
                {
                    id(baseline[ref]): baseline[ref] for ref in units if ref in baseline
                }.values()
            ),
        },
    )
