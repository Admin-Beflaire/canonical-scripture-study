"""Prepared passage lookup rows (P13): one row per mapped target of a reader anchor, or one gap row.

A lookup output covers whole reader chapters of one book of one source revision. Its rows come
from the book's checked reader mappings (baselines and explicit links) and its native verse
spans and notes, as the text and reader recipes prepare them; nothing is read from D1. A row
names the saved spans by their deterministic IDs, so D1 refuses a row whose span was not saved.
Anchors without a checked mapping get no row: Study keeps its labelled native-only rule there.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Iterator, Sequence

from .evidence import OutputBasis, canonical_digest
from .reader_references import add_manifest, reader_catalogue, reader_orders
from .records import D1_BATCH_LIMIT, RecordError, RecordSet

PASSAGE_LOOKUP = "passage_lookup"
METHOD_VERSION = "passage-lookup/1"
# Statements a lookup unit writes besides its rows: its output, manifest artifact and coverage.
REGISTRATION_STATEMENTS = 3
_TEXT = "numbered_text"


@dataclass(frozen=True)
class _Mapping:
    """One checked mapping of an anchor and role; a gap has no targets."""

    role: str
    status: str
    basis: dict
    targets: list[_Target]
    gap_reason: str | None = None
    # A gap's native verses that hold alternate wording only (named by its link's basis).
    gap_units: tuple[str, ...] = ()


@dataclass(frozen=True)
class _Target:
    """One native verse a mapping reaches, whole or in part."""

    unit_id: str
    mapped_span_id: str
    part: tuple[int, int] | None


class _Book:
    """The prepared records of one book that lookup rows read."""

    def __init__(self, text: RecordSet, readers: RecordSet, native_book: str):
        catalogue, self.book = reader_catalogue(native_book)
        self.version = catalogue["reader_scheme_version"]
        self.native_book = native_book
        self.verses = {
            span["segments_json"][0]["unit_id"]: span
            for span in text.rows("native_span")
            if span["kind"] == "verse"
        }
        self.noted = {row["span_id"] for row in text.rows("annotation")}
        self.spans = {span["id"]: span for span in readers.rows("native_span")}
        self.links: dict[str, list[dict]] = {}
        for link in sorted(
            readers.rows("reader_reference_link"), key=lambda row: row["ordinal"]
        ):
            self.links.setdefault(link["reader_ref"], []).append(link)
        self.bases = {
            anchor: base
            for base in readers.rows("reader_reference_base")
            for anchor in _checked_anchors(base)
        }
        revisions = {
            revision
            for records in (text, readers)
            for row in records.rows("prepared_output")
            for revision in row["input_revisions_json"][:1]
        }
        if len(revisions) != 1:
            raise RecordError("A passage lookup reads one source revision")
        [self.revision] = revisions
        self.relies_on: set[str] = set()

    def alternate_only(self, unit_ids: Sequence[str]) -> list[dict]:
        """The verse spans among `unit_ids` that have no base wording but notes, in order: the
        wording only a second text prints."""
        spans = (self.verses.get(unit) for unit in unit_ids)
        found = [
            span
            for span in spans
            if span and span["reading_kind"] == "gap" and span["id"] in self.noted
        ]
        self.relies_on.update(span["output_id"] for span in found)
        return found

    def verse(self, unit_id: str) -> dict:
        span = self.verses.get(unit_id)
        if span is None or span["reading_kind"] == "gap":
            raise RecordError(f"Mapped native verse {unit_id} has no prepared wording")
        return span


def _checked_anchors(base: dict) -> Iterator[str]:
    for item in base["checked_extent_json"]["ranges"]:
        for verse in range(item["first_verse"], item["last_verse"] + 1):
            yield f"{item['book_id']}.{item['chapter']}.{verse}"


def _targets(book: _Book, link: dict) -> list[_Target]:
    """The native verses one explicit link reaches, one per segment of its span."""
    span = book.spans[link["span_id"]]
    targets = []
    for segment in span["segments_json"]:
        unit, start, end = segment["unit_id"], segment["start"], segment["end"]
        length = book.verse(unit)["segments_json"][0]["end"]
        whole = (start, end) == (0, length)
        targets.append(_Target(unit, span["id"], None if whole else (start, end)))
    return targets


def _mapped(book: _Book, anchor: str) -> Iterator[_Mapping]:
    """The checked mappings of an anchor, in order. A baseline applies only where no link
    gives the numbered text, as in Study's reader path."""
    links = book.links.get(anchor, [])
    for link in links:
        basis = {
            "mapping_id": link["id"],
            "mapping_kind": "link",
            "evidence": link["basis_json"],
        }
        book.relies_on.add(link["output_id"])
        targets = [] if link["span_id"] is None else _targets(book, link)
        units = tuple(link["basis_json"].get("native_units", ()))
        yield _Mapping(
            link["role"], link["status"], basis, targets, link["gap_reason"], units
        )
    base = book.bases.get(anchor)
    if base is not None and not any(link["role"] == _TEXT for link in links):
        book.relies_on.add(base["output_id"])
        chapter, verse = anchor.split(".")[1:]
        unit = f"{book.native_book}.{chapter}.{verse}"
        whole = _Target(unit, book.verse(unit)["id"], None)
        basis = {
            "mapping_id": base["id"],
            "mapping_kind": "baseline",
            "evidence": base["basis_json"],
        }
        yield _Mapping(_TEXT, "exact", basis, [whole])


def _row(book: _Book, common: dict, target: _Target) -> dict[str, Any]:
    """A row for one mapped native verse: the whole verse keys its text and notes."""
    verse = book.verse(target.unit_id)
    book.relies_on.add(verse["output_id"])
    noted = verse["id"] in book.noted
    return {
        **common,
        "native_ref": target.unit_id,
        "span_id": verse["id"],
        "mapped_span_id": target.mapped_span_id,
        "gap_reason": None,
        "part_start": target.part[0] if target.part else None,
        "part_end": target.part[1] if target.part else None,
        "text_content_id": verse["content_id"],
        "text_ranges_json": verse["body_ranges_json"] or None,
        "notes_state": "present" if noted else "empty",
        "notes_output_id": verse["output_id"] if noted else None,
    }


def _gap(common: dict, reason: str | None, verse: dict | None = None) -> dict[str, Any]:
    """A gap row. It keeps the gap's status and reason; `verse` is a native verse that has
    alternate wording only, whose notes the row carries."""
    return {
        **common,
        "native_ref": verse["segments_json"][0]["unit_id"] if verse else None,
        "span_id": verse["id"] if verse else None,
        "mapped_span_id": None,
        "gap_reason": reason,
        "part_start": None,
        "part_end": None,
        "text_content_id": None,
        "text_ranges_json": None,
        "notes_state": "present" if verse else None,
        "notes_output_id": verse["output_id"] if verse else None,
    }


def _anchor_rows(book: _Book, output_id: str, anchor: str, order: int) -> list[dict]:
    rows: list[dict] = []
    ordinals: dict[str, int] = {}
    for mapping in _mapped(book, anchor):
        carried = book.alternate_only(mapping.gap_units)
        for target in mapping.targets or carried or [None]:
            common = {
                "output_id": output_id,
                "source_revision_id": book.revision,
                "reader_scheme_version": book.version,
                "reader_order": order,
                "role": mapping.role,
                "ordinal": ordinals.get(mapping.role, 0),
                "reader_ref": anchor,
                "status": mapping.status,
                "basis_json": mapping.basis,
                "units_json": [],
            }
            ordinals[mapping.role] = common["ordinal"] + 1
            if isinstance(target, _Target):
                rows.append(_row(book, common, target))
            else:
                rows.append(_gap(common, mapping.gap_reason, target))
    return rows


def build_lookup_output(
    text: RecordSet, readers: RecordSet, anchors: Sequence[str], native_book: str
) -> RecordSet:
    """One lookup output over consecutive reader anchors of one book.

    `text` holds the book's native evidence outputs and `readers` its reader-reference outputs,
    as their recipes prepare them. The output records every output its rows rely on.
    """
    book = _Book(text, readers, native_book)
    orders = reader_orders()
    try:
        first, last = orders[anchors[0]], orders[anchors[-1]]
    except (IndexError, KeyError):
        raise RecordError(
            "A lookup unit needs reader anchors of the catalogue"
        ) from None
    if [orders.get(anchor) for anchor in anchors] != list(range(first, last + 1)):
        raise RecordError("A lookup unit covers consecutive reader anchors")
    # The output's identity records what its rows rely on, so the rows come first.
    rows = [
        row
        for anchor in anchors
        for row in _anchor_rows(book, "pending", anchor, orders[anchor])
    ]
    basis = OutputBasis(
        PASSAGE_LOOKUP,
        (book.revision,),
        METHOD_VERSION,
        {"reader_scheme_version": book.version, "relies_on": sorted(book.relies_on)},
        {
            "coordinate_version": book.version,
            "unit_ids": list(anchors),
            "source_revision_id": book.revision,
            "reader_order_range": [first, last],
        },
    )
    records = RecordSet()
    records.add("prepared_output", basis.row())
    for row in rows:
        records.add(PASSAGE_LOOKUP, {**row, "output_id": basis.output_id})
    return _register(records, basis, book)


def _register(records: RecordSet, basis: OutputBasis, book: _Book) -> RecordSet:
    rows = records.rows(PASSAGE_LOOKUP)
    manifest = {
        "version": "passage-lookup-manifest/1",
        "output_id": basis.output_id,
        "reader_scheme_version": book.version,
        "anchor_count": len(basis.extent["unit_ids"]),
        "row_count": len(rows),
        "relies_on": basis.parameters["relies_on"],
        "rows_digest": canonical_digest(rows),
    }
    artifact_id = add_manifest(
        records, book.revision, basis.output_id, "lookup-manifest", manifest
    )
    # Every anchor of the range is answered: rows where a checked mapping exists, else
    # none, and Study keeps its native-only rule there.
    records.add(
        "coverage",
        {
            "output_id": basis.output_id,
            "source_revision_id": book.revision,
            "method_version": METHOD_VERSION,
            "capability": PASSAGE_LOOKUP,
            "state": "available",
            "native_extent_json": {"unit_ids": list(basis.extent["unit_ids"])},
            "index_artifact_id": artifact_id,
            "dependencies_json": [],
            "limitation": None,
        },
    )
    if len(records.statements()) > D1_BATCH_LIMIT:
        raise RecordError(
            "Lookup unit exceeds one D1 batch; the recipe must use smaller units"
        )
    return records
