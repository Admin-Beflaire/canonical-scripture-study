"""Prepare one book's optimized chapter shards and D1-ready reference/key records.

No storage or publication is performed here. Component documentation and any
unmatched variant summary notes remain separate attributed source content for
the later checked loader, never R2 indexes. This module covers TAHOT/TAGNT;
its intermediate records are not a complete target candidate.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import asdict, dataclass, replace
import hashlib
from itertools import groupby
import json

from ...prepare.reader_references import (
    chapter_anchors,
    reader_catalogue,
    reader_orders,
)
from ...prepare.records import RecordError
from .direct_format import (
    HEADINGS,
    KEPT,
    ComponentInput,
    SummaryNote,
    clean_row,
    inspect_component,
    shard_words,
)
from .direct_keys import POSITION_FORMAT, KeyPage, ShardIndex, index_verses, merge_shard_indexes
from .prepare import Verse, book_verses, evidence_specs
from .reader_references import _reader_anchor
from .source import Component, LICENCE

METHOD = "stepbible-direct-shards/1"
ROW_STRIDE = 65536


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


@dataclass(frozen=True)
class ChapterShard:
    chapter: str
    r2_key: str
    body: bytes
    sha256: str
    header_length: int
    header_digest: str


@dataclass(frozen=True)
class Locator:
    scheme: str
    reference_key: str
    reference_ordinal: int
    native_identity: str
    native_order: int
    reader_role: str
    mapping_state: str
    coverage_state: str
    piece: int
    chapter: str
    byte_start: int
    byte_length: int
    sha256: str
    native_length: int
    mapped_start: int
    mapped_end: int


@dataclass(frozen=True)
class Supplement:
    note: SummaryNote
    native_refs: tuple[str, ...]
    matches_retained_cell: bool


@dataclass(frozen=True)
class PreparedBook:
    revision: str
    book: str
    position_format: str
    documentation: bytes
    shards: tuple[ChapterShard, ...]
    locators: tuple[Locator, ...]
    keys: tuple[KeyPage, ...]
    supplemental_notes: tuple[Supplement, ...]
    unresolved_reader_refs: tuple[str, ...]
    missing_analyses: int
    audit: dict[str, int]
    notes: dict[str, list[dict]]


def _chapter(ref: str) -> str:
    return ref.rsplit(".", 1)[0]


def _header(component: Component, chapter: str, documentation: bytes) -> bytes:
    identity = component.identity()
    value = {
        "format": METHOD,
        "source": identity.work.id,
        "revision": component.revision_id,
        "component_sha256": component.sha256,
        "chapter": chapter,
        "columns": HEADINGS[component.source.key],
        "retained_cells": KEPT[component.source.key],
        "attribution": identity.attribution,
        "licence": LICENCE,
        "origin": identity.origin,
        "documentation_sha256": digest(documentation),
        "native_scheme": component.coordinate_version,
        "versification": component.source.versification,
        "base_edition": component.source.base_edition,
        "changes": "Selected columns only; original word rows and variants retained; translation and repeated summaries excluded.",
        "reading": "Use declared base edition only for Greek wording; other-edition rows remain evidence. Reader verse 0 is a psalm title, above verse 1. Preserve Hebrew row divisions and type markers.",
    }
    return (
        "# " + json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n"
    ).encode("utf-8")


def _locator(
    verse: Verse,
    order: int,
    scheme: str,
    ref: str,
    ref_order: int,
    role: str,
    piece: int,
    first: int,
    stop: int,
    offsets: list[int],
    body: bytearray,
) -> Locator:
    lower, upper = offsets[first], offsets[stop]
    spans = [span for span in verse.ranges[first:stop] if span is not None]
    base = any(a < b for a, b in spans)
    return Locator(
        scheme,
        ref,
        ref_order,
        verse.unit_id,
        order * ROW_STRIDE + first,
        role,
        "exact" if first == 0 and stop == len(verse.words) else "partial",
        "available" if base else "partial",
        piece,
        _chapter(verse.unit_id),
        lower,
        upper - lower,
        digest(bytes(body[lower:upper])),
        len(verse.text),
        spans[0][0] if spans else 0,
        spans[-1][1] if spans else 0,
    )


def _verse_locators(
    verse: Verse,
    order: int,
    component: Component,
    offsets: list[int],
    body: bytearray,
    pieces: Counter[str],
    catalogue: dict,
    book_info: dict,
) -> list[Locator]:
    if len(verse.words) >= ROW_STRIDE:
        raise RecordError("Candidate native verse exceeds recorded row-order range")
    result = [
        _locator(
            verse,
            order,
            component.coordinate_version,
            verse.unit_id,
            order,
            "native",
            0,
            0,
            len(verse.words),
            offsets,
            body,
        )
    ]
    version = catalogue["reader_scheme_version"]
    for marker, rows in groupby(
        enumerate(verse.words), key=lambda pair: pair[1].reference
    ):
        indices = [index for index, _ in rows]
        anchor, role = _reader_anchor(marker, book_info, verse.words[0].book)
        ref = ".".join(map(str, anchor))
        result.append(
            _locator(
                verse,
                order,
                version,
                ref,
                reader_orders()[ref],
                role,
                pieces[ref],
                indices[0],
                indices[-1] + 1,
                offsets,
                body,
            )
        )
        pieces[ref] += 1
    return result


def _make_shards(
    verses: tuple[Verse, ...], component: Component, book: str, source: ComponentInput
):
    catalogue, book_info = reader_catalogue(book)
    chapters: dict[str, list[tuple[int, Verse]]] = defaultdict(list)
    for order, verse in enumerate(verses):
        chapters[_chapter(verse.unit_id)].append((order, verse))
    shards, locators = [], []
    pieces: Counter[str] = Counter()
    for chapter, items in chapters.items():
        header = _header(component, chapter, source.documentation)
        body = bytearray(header)
        for order, verse in items:
            offsets = [len(body)]
            for word in verse.words:
                body.extend(
                    clean_row(source.lines[word.line - 1], component.source.key)
                )
                offsets.append(len(body))
            locators.extend(
                _verse_locators(
                    verse, order, component, offsets, body, pieces, catalogue, book_info
                )
            )
        payload = bytes(body)
        sha = digest(payload)
        shards.append(
            ChapterShard(
                chapter,
                f"direct/{component.revision_id}/{chapter}/{sha}/words.tsv",
                payload,
                sha,
                len(header),
                digest(header),
            )
        )
    return tuple(shards), _composite(locators, catalogue["reader_scheme_version"])


def _composite(locators: list[Locator], reader_scheme: str) -> tuple[Locator, ...]:
    targets: dict[str, set[str]] = defaultdict(set)
    for item in locators:
        if item.scheme == reader_scheme:
            targets[item.reference_key].add(item.native_identity)
    return tuple(
        replace(item, mapping_state="composite")
        if item.scheme == reader_scheme and len(targets[item.reference_key]) > 1
        else item
        for item in locators
    )


def _supplements(
    verses: tuple[Verse, ...], component: Component, source: ComponentInput
):
    retained: dict[str, set[str]] = defaultdict(set)
    native: dict[str, set[str]] = defaultdict(set)
    for verse in verses:
        for word in verse.words:
            cells = source.lines[word.line - 1].split("\t")
            retained[word.reference].update(
                cells[i].strip() for i in KEPT[component.source.key]
            )
            native[word.reference].add(verse.unit_id)
    result = []
    book = verses[0].words[0].book
    for note in source.summary_notes:
        if note.marker.split(".", 1)[0] != book:
            continue
        # Preserve source line/column even when wording matches a retained cell.
        # The later checked loader may omit a proven duplicate, not an ambiguous placement.
        result.append(
            Supplement(
                note,
                tuple(sorted(native[note.marker])),
                note.value.strip() in retained[note.marker],
            )
        )
    return tuple(result)


def verify_byte_ranges(book: PreparedBook) -> None:
    """Verify content identity and native partition, including mapped subranges."""
    by_chapter = {shard.chapter: shard for shard in book.shards}
    if len(by_chapter) != len(book.shards):
        raise RecordError("Duplicate candidate chapter")
    native: dict[str, list[Locator]] = defaultdict(list)
    for locator in book.locators:
        shard = by_chapter.get(locator.chapter)
        if shard is None:
            raise RecordError("Candidate locator names an unknown chapter")
        stop = locator.byte_start + locator.byte_length
        if not shard.header_length <= locator.byte_start < stop <= len(shard.body):
            raise RecordError("Candidate locator outside word-line body")
        if digest(shard.body[locator.byte_start : stop]) != locator.sha256:
            raise RecordError("Candidate locator digest mismatch")
        if locator.reader_role == "native":
            native[locator.chapter].append(locator)
    for shard in book.shards:
        _verify_chapter(shard, native[shard.chapter])


def _verify_chapter(shard: ChapterShard, locators: list[Locator]) -> None:
    if (
        digest(shard.body) != shard.sha256
        or digest(shard.body[: shard.header_length]) != shard.header_digest
    ):
        raise RecordError("Candidate chapter or header digest mismatch")
    position = shard.header_length
    for locator in locators:
        if locator.byte_start != position:
            raise RecordError(
                "Candidate native locators overlap or leave unindexed word rows"
            )
        position += locator.byte_length
    if position != len(shard.body):
        raise RecordError(
            "Candidate chapter body is not fully covered by native locators"
        )


def _notes(verses, component):
    _, annotations = evidence_specs(verses, component)
    result = defaultdict(list)
    for annotation in annotations:
        result[annotation.span_key].append(asdict(annotation))
    return dict(result)


def index_shard(shard: ChapterShard, component: Component, book: str) -> ShardIndex:
    """Step two: index a single verified serving shard, not the original component."""
    if (
        digest(shard.body) != shard.sha256
        or digest(shard.body[:shard.header_length]) != shard.header_digest
        or not 0 < shard.header_length < len(shard.body)
    ):
        raise RecordError("Candidate shard or header digest mismatch")
    try:
        header = json.loads(shard.body[2:shard.header_length])
    except (UnicodeError, ValueError) as error:
        raise RecordError("Invalid serving shard header") from error
    if (
        header.get("format") != METHOD
        or header.get("revision") != component.revision_id
        or header.get("component_sha256") != component.sha256
        or header.get("chapter") != shard.chapter
        or header.get("retained_cells") != list(KEPT[component.source.key])
    ):
        raise RecordError("Serving shard uses a different source or layout basis")
    words = shard_words(
        shard.body[shard.header_length:], component.source.key, component.source.language
    )
    if any(word.book != book or _chapter(word.unit_id) != shard.chapter for word in words):
        raise RecordError("Serving shard contains another chapter")
    return index_verses(book_verses(words, component, book), component)


def prepare_book(data: bytes, component: Component, book: str) -> PreparedBook:
    source = inspect_component(data, component)
    verses = book_verses(source.words, component, book)
    shards, locators = _make_shards(verses, component, book, source)
    catalogue, book_info = reader_catalogue(book)
    reader_scheme = catalogue["reader_scheme_version"]
    present = {row.reference_key for row in locators if row.scheme == reader_scheme}
    unresolved = tuple(
        ref
        for chapter in chapter_anchors(book_info)
        for ref in chapter
        if ref not in present
    )
    keys, missing = merge_shard_indexes(
        tuple(index_shard(shard, component, book) for shard in shards)
    )
    prepared = PreparedBook(
        component.revision_id,
        book,
        POSITION_FORMAT,
        source.documentation,
        shards,
        locators,
        keys,
        _supplements(verses, component, source),
        unresolved,
        missing,
        source.audit,
        _notes(verses, component),
    )
    verify_byte_ranges(prepared)
    return prepared
