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
from ...indexes.direct_rows import INDEX_FAMILIES, POSITION_FORMAT, KeyPage
from .direct_keys import (
    ShardIndex,
    index_verses,
    merge_shard_indexes,
)
from .lxx_mapping import ReaderGap, mapped_locators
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
    mapping_basis: str = ""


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
    reader_gaps: tuple[ReaderGap, ...] = ()


@dataclass(frozen=True)
class ShardedBook:
    """Source-shaped data only; no occurrence pages or reference indexes."""

    revision: str
    book: str
    documentation: bytes
    shards: tuple[ChapterShard, ...]
    supplemental_notes: tuple[Supplement, ...]
    audit: dict[str, int]


@dataclass(frozen=True)
class AnalyzedShard:
    """Local positions and reference evidence reusable at a new book offset."""

    shard_sha256: str
    keys: ShardIndex
    locators: tuple[Locator, ...]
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
        "licence": identity.revision.details.get("licence")
        if component.source.retained
        else LICENCE,
        "origin": identity.origin,
        "documentation_sha256": digest(documentation),
        **(
            {
                "source_metadata": documentation.decode("utf-8"),
                **{
                    key: identity.revision.details[key]
                    for key in ("registered_attribution", "terms_basis", "notices")
                    if key in identity.revision.details
                },
            }
            if component.source.retained
            else {}
        ),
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
    if component.source.key == "lxx":
        return result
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


@dataclass(frozen=True)
class CleanBook:
    revision: str
    book: str
    documentation: bytes
    verses: tuple[tuple[str, bytes], ...]
    supplemental_notes: tuple[Supplement, ...]
    audit: dict[str, int]


def clean_book(source: ComponentInput, component: Component, book: str) -> CleanBook:
    """Clean an already analyzed component, keeping attributed source notes."""
    verses = book_verses(source.words, component, book)
    rows = tuple(
        (
            verse.unit_id,
            b"".join(
                clean_row(source.lines[word.line - 1], component.source.key)
                for word in verse.words
            ),
        )
        for verse in verses
    )
    return CleanBook(
        component.revision_id,
        book,
        source.documentation,
        rows,
        _supplements(verses, component, source),
        source.audit,
    )


def split_shards(cleaned: CleanBook, component: Component) -> ShardedBook:
    """Divide the cleaned native stream into chapter shards; no indexing."""
    if cleaned.revision != component.revision_id:
        raise RecordError("Cleaned book belongs to another component")
    # The retained LXX can return to an earlier chapter (e.g. Proverbs).
    # Partition consecutive chapter runs, never regroup their native order.
    runs: Counter[str] = Counter()
    shards = []
    for native_chapter, entries in groupby(
        cleaned.verses, key=lambda item: _chapter(item[0])
    ):
        runs[native_chapter] += 1
        chapter = native_chapter
        if runs[native_chapter] > 1:
            chapter += f"~{runs[native_chapter]}"
        header = _header(component, chapter, cleaned.documentation)
        payload = header + b"".join(rows for _, rows in entries)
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
    return ShardedBook(
        cleaned.revision,
        cleaned.book,
        cleaned.documentation,
        tuple(shards),
        cleaned.supplemental_notes,
        cleaned.audit,
    )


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


def note_records(verses, component):
    _, annotations = evidence_specs(verses, component)
    result = defaultdict(list)
    for annotation in annotations:
        result[annotation.span_key].append(asdict(annotation))
    if component.source.key == "lxx":
        for verse in verses:
            for row, word in enumerate(verse.words):
                if word.cells[9]:
                    result[verse.unit_id].append(
                        {
                            "kind": "edition_note",
                            "row": row,
                            "wording": word.cells[9],
                            "provider": component.source.provider,
                        }
                    )
    return dict(result)


def read_shard(shard: ChapterShard, component: Component, book: str):
    """Read exact retained cells from a verified shard, independent of the original."""
    if (
        digest(shard.body) != shard.sha256
        or digest(shard.body[: shard.header_length]) != shard.header_digest
        or not 0 < shard.header_length < len(shard.body)
    ):
        raise RecordError("Candidate shard or header digest mismatch")
    try:
        header = json.loads(shard.body[2 : shard.header_length])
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
        shard.body[shard.header_length :],
        component.source.key,
        component.source.language,
    )
    if any(
        word.book != book or _chapter(word.unit_id) != shard.chapter.split("~", 1)[0]
        for word in words
    ):
        raise RecordError("Serving shard contains another chapter")
    return book_verses(words, component, book)


def byte_positions(shard: ChapterShard) -> tuple[int, ...]:
    """Record UTF-8 line boundaries, independent of reference and word indexing."""
    offsets = [shard.header_length]
    for line in shard.body[shard.header_length :].splitlines(keepends=True):
        offsets.append(offsets[-1] + len(line))
    return tuple(offsets)


def reference_records(shard, verses, component, book, offsets=None):
    """Derive native/reader ranges from the checked shard and byte boundaries."""
    catalogue, book_info = reader_catalogue(book)
    pieces: Counter[str] = Counter()
    locators = []
    body = bytearray(shard.body)
    line_offsets = byte_positions(shard) if offsets is None else offsets
    for order, verse in enumerate(verses):
        boundaries = [line_offsets[word.line - 1] for word in verse.words]
        boundaries.append(line_offsets[verse.words[-1].line])
        locators.extend(
            _verse_locators(
                verse, order, component, boundaries, body, pieces, catalogue, book_info
            )
        )
    return tuple(replace(locator, chapter=shard.chapter) for locator in locators)


def index_shard(
    shard: ChapterShard, component: Component, book: str, *, assignments=None
) -> AnalyzedShard:
    """Compose the local reference, note and exact-key builders when all are needed."""
    verses = read_shard(shard, component, book)
    return AnalyzedShard(
        shard.sha256,
        index_verses(verses, component, assignments=assignments),
        reference_records(shard, verses, component, book),
        note_records(verses, component),
    )


def prepare_shards(data: bytes, component: Component, book: str) -> ShardedBook:
    """Compose source analysis, cleaning and sharding when all are needed."""
    return split_shards(
        clean_book(inspect_component(data, component), component, book), component
    )


def _merge_locators(indexes, reader_scheme):
    locators, notes = [], {}
    native = 0
    pieces: Counter[str] = Counter()
    for analyzed in indexes:
        for locator in analyzed.locators:
            is_reader = locator.scheme == reader_scheme
            locators.append(
                replace(
                    locator,
                    native_order=locator.native_order + native * ROW_STRIDE,
                    reference_ordinal=locator.reference_ordinal
                    if is_reader
                    else locator.reference_ordinal + native,
                    piece=pieces[locator.reference_key] if is_reader else locator.piece,
                )
            )
            if is_reader:
                pieces[locator.reference_key] += 1
        native += analyzed.keys.native_count
        if notes.keys() & analyzed.notes.keys():
            raise RecordError("Native note targets occur in more than one shard")
        notes.update({key: list(value) for key, value in analyzed.notes.items()})
        for unit, links in analyzed.keys.lemma_notes.items():
            notes.setdefault(unit, []).extend(links)
    return _composite(locators, reader_scheme), notes


def index_book(
    source: ShardedBook, component: Component, *, indexes=None, assignments=None
) -> PreparedBook:
    """Combine checked local analyses; unchanged shard results can be reused.

    The caller may supply analyses for the unchanged shards. Every supplied
    analysis must be bound to the exact shard and method by the checkpoint
    verifier before reuse. This pure builder does not authorize that reuse.
    """
    if source.revision != component.revision_id:
        raise RecordError("Sharded book has a different source revision")
    if indexes is None:
        indexes = tuple(
            index_shard(shard, component, source.book, assignments=assignments)
            for shard in source.shards
        )
    if len(indexes) != len(source.shards) or any(
        item.shard_sha256 != shard.sha256 or item.keys.families != INDEX_FAMILIES
        for item, shard in zip(indexes, source.shards, strict=True)
    ):
        raise RecordError("Incomplete or mismatched shard index inventory")
    keys, missing = merge_shard_indexes(tuple(item.keys for item in indexes))
    return assemble_book(source, component, indexes, keys, missing)


def assemble_book(source, component, indexes, keys, missing):
    """Assemble references and coverage from checked local analyses and pages."""
    catalogue, book_info = reader_catalogue(source.book)
    scheme = catalogue["reader_scheme_version"]
    locators, notes = _merge_locators(indexes, scheme)
    gaps = ()
    if component.source.key == "lxx":
        locators, gaps = mapped_locators(source.documentation, source.book, locators)
    present = {
        row.reference_key
        for row in locators
        if row.scheme == scheme and row.reader_role != "superscription"
    }
    present.update(gap.reference for gap in gaps if gap.role == "numbered_text")
    unresolved = tuple(
        ref
        for chapter in chapter_anchors(book_info)
        for ref in chapter
        if ref not in present
    )
    prepared = PreparedBook(
        source.revision,
        source.book,
        POSITION_FORMAT,
        source.documentation,
        source.shards,
        locators,
        keys,
        source.supplemental_notes,
        unresolved,
        missing,
        source.audit,
        notes,
        gaps,
    )
    verify_byte_ranges(prepared)
    return prepared


def prepare_book(
    data: bytes, component: Component, book: str, *, assignments=None
) -> PreparedBook:
    """Compose the two independently reusable source and index stages."""
    return index_book(
        prepare_shards(data, component, book), component, assignments=assignments
    )
