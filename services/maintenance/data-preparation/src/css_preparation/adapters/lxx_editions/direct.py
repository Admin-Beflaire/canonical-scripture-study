"""Lossless direct chapter shards of reviewed edition/witness amalgam rows.

The existing edition parser checks the original artifact, anchors and stream
order. Keep the exact reading dictionaries, not inferred common wording or
invented witness readings. Each qualified occurrence points to its actual row
and reading; editorial streams do not participate in witness/base counts.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import asdict, dataclass
import json

from css_shared.direct_positions import MAX_PAGE_HITS, POSITION, position_pages

from ...prepare.direct import DirectBuilder
from ...prepare.direct_entries import json_line
from ...prepare.reader_references import reader_orders
from ...prepare.records import RecordError
from .book import GREEK, Row, _base_units, _by_verse, _read, read_book
from .reader import GAPS, _baseline, _checked_catalogue, _segments

METHOD = "amalgam-direct/1"


@dataclass(frozen=True)
class EditionShard:
    chapter: str
    data: bytes
    header_length: int


def split_edition_shards(original, book_id, base_stream):
    """Validate the source then retain every attributed row in native chapter order."""
    metadata, rows = _read(original)
    if (
        metadata["book"] != book_id
        or base_stream not in metadata["inputs"]
        or set(metadata["inputs"]) != set(metadata["coverage"])
    ):
        raise RecordError("Amalgam source identity or coverage differs")
    anchors = _base_units(rows, base_stream, book_id)
    chapters = defaultdict(list)
    for unit, verse in _by_verse(rows, anchors).items():
        chapters[unit.rsplit(".", 1)[0]].append((unit, verse))
    shards = []
    for chapter, verses in chapters.items():
        header = json_line(
            {
                "format": METHOD,
                "base_stream": base_stream,
                "metadata": metadata,
                "chapter": chapter,
            }
        )
        lines = [
            json_line({"unit": unit, **asdict(row)})
            for unit, verse in verses
            for row in verse
        ]
        shards.append(EditionShard(chapter, header + b"".join(lines), len(header)))
    return tuple(shards)


def read_edition_shard(shard):
    """Parse only the retained serving shard; offsets refer to its actual UTF-8 bytes."""
    header = json.loads(shard.data[: shard.header_length])
    if header["format"] != METHOD or header["chapter"] != shard.chapter:
        raise RecordError("Incompatible amalgam shard header")
    verses = defaultdict(list)
    offsets = {}
    cursor = shard.header_length
    for line in shard.data[cursor:].splitlines(keepends=True):
        entry = json.loads(line)
        unit = entry.pop("unit")
        if unit.rsplit(".", 1)[0] != shard.chapter:
            raise RecordError("Amalgam row lies outside its shard")
        if unit not in offsets:
            offsets[unit] = [cursor, 0]
        offsets[unit][1] += len(line)
        verses[unit].append(Row(**entry))
        cursor += len(line)
    return header, verses, offsets


def _qualifiers(stream, header):
    if stream == header["base_stream"]:
        yield ("base", "")
    item = header["metadata"]["inputs"][stream]
    # A manuscript evidence pointer attached to an editorial reading does
    # not itself create a manuscript stream.
    kind = "witness" if item.get("kind") == "manuscript" else "edition"
    yield (kind, stream)


def _forms(row, reading, base):
    form = reading["form"]
    yield "word", GREEK.normalize(form)
    # Row-level analysis belongs to the reviewed base. Alternative analysis
    # is indexed only when supplied with its own attribution on the reading.
    tags = row.tags if reading["stream_key"] == base else reading.get("analysis", {})
    if not tags.get("tag_origin"):
        return
    yield "form", GREEK.normalize(form)
    lemma = tags.get("strongs") or tags.get("lemma")
    if lemma:
        yield "lemma", lemma
    if tags.get("morphology"):
        yield "grammar", tags["morphology"]


def _collect_positions(verses, header, native_start=0):
    hits = defaultdict(list)
    for ordinal, rows in enumerate(verses.values(), native_start):
        for row_number, row in enumerate(rows):
            for reading_number, reading in enumerate(row.readings):
                position = (
                    reading["native_order"] - 1,
                    ordinal,
                    row_number,
                    reading_number,
                    0,
                )
                for qualifier in _qualifiers(reading["stream_key"], header):
                    for family, key in _forms(row, reading, header["base_stream"]):
                        hits[(*qualifier, family, key)].append(position)
    return hits


def _coverage_note(rows, header):
    metadata = header["metadata"]
    attested = defaultdict(set)
    for row in rows:
        for reading in row.readings:
            attested[reading["stream_key"]].add(reading["native_ref"])
    return {
        "textual_variants": [
            {
                "row": row.word_id,
                "anchor": row.anchor_id,
                "readings": row.readings,
                "absences": row.absences,
                "analysis": row.tags,
            }
            for row in rows
            if len(row.readings) > 1 or row.absences or row.anchor_id != row.word_id
        ],
        "witness_coverage": [
            {
                "stream_key": stream,
                "native_refs": sorted(attested[stream]),
                "source_coverage": metadata["coverage"][stream],
                "state": "attested" if attested[stream] else "unavailable",
                "checked_absences": [
                    absence
                    for row in rows
                    for absence in row.absences
                    if absence["stream_key"] == stream
                ],
            }
            for stream in sorted(metadata["inputs"])
        ],
    }


def _native_records(builder, shards, book):
    result, all_hits, native_start = {}, defaultdict(list), 0
    for shard in shards:
        header, verses, offsets = read_edition_shard(shard)
        object_id = builder.object(shard.data, header_length=shard.header_length)
        hits = _collect_positions(verses, header, native_start)
        for key, positions in hits.items():
            all_hits[key].extend(positions)
        notes = bytearray()
        note_offsets = {}
        for unit, rows in verses.items():
            note = json_line(_coverage_note(rows, header))
            note_offsets[unit] = (len(notes), len(note))
            notes.extend(note)
        note_id = builder.object(bytes(notes), format="amalgam-notes/1")
        for ordinal, unit in enumerate(verses, native_start):
            ref = builder.reference((unit, 0, len(book.text.unit(unit))))
            start, length = offsets[unit]
            note_start, note_length = note_offsets[unit]
            result[unit] = (
                ordinal,
                ref,
                builder.range(object_id, start, length),
                builder.range(note_id, note_start, note_length),
            )
        native_start += len(verses)
    return result, all_hits


def _mapped(
    builder, native, *, scheme, ref, ordinal, segments, status, basis, role="word_lines"
):
    for piece, (unit, start, end) in enumerate(segments):
        order, whole, words, notes = native[unit]
        common = {
            "scheme": scheme,
            "reference_key": ref,
            "piece": piece,
            "reference_ordinal": ordinal,
            "native_order": order,
            "native_ref_json": whole,
            "mapped_ref_json": builder.reference((unit, start, end)),
            "mapping_state": status,
            "mapping_basis": basis,
            "coverage_state": "available",
        }
        builder.add("passage", role=role, **common, **words)
        builder.add("passage", role="notes", **common, **notes)


def _native_passages(builder, native):
    for unit, (ordinal, ref, words, notes) in native.items():
        common = {
            "scheme": builder.source.coordinate,
            "reference_key": unit,
            "piece": 0,
            "reference_ordinal": ordinal,
            "native_order": ordinal,
            "native_ref_json": ref,
            "mapping_state": "exact",
            "mapping_basis": METHOD,
            "coverage_state": "available",
        }
        builder.add("passage", role="word_lines", **common, **words)
        builder.add("passage", role="notes", **common, **notes)


def _reader_passages(builder, book, native):
    anchors = _checked_catalogue(book)
    mapping = book.metadata["reader_map"]
    scheme = mapping["catalogue"]["version"]
    links = [
        link for link in mapping["links"] if link["stream_key"] == book.base_stream
    ]
    if len({(link["reader_ref"], link["role"]) for link in links}) != len(links):
        raise RecordError("Duplicate explicit reader mapping")
    baseline = _baseline(book, anchors, links)
    present = set()
    for ref, entry in baseline.items():
        span = book.spans[ref][0].segments
        _mapped(
            builder,
            native,
            scheme=scheme,
            ref=ref,
            ordinal=reader_orders()[ref],
            segments=span,
            status="exact",
            basis=entry["evidence"],
        )
        present.add(ref)
    for link in links:
        ref, status = link["reader_ref"], link["status"]
        if ref not in anchors or not link["evidence"]:
            raise RecordError("Unchecked reader mapping")
        present.add(ref)
        role = "superscription" if link["role"] == "superscription" else "word_lines"
        if status in GAPS:
            if link["spans"] or not link.get("reason"):
                raise RecordError("Invalid checked reader gap")
            _gap(builder, scheme, ref, status, link["reason"], role)
        else:
            _mapped(
                builder,
                native,
                scheme=scheme,
                ref=ref,
                ordinal=reader_orders()[ref],
                segments=_segments(book, link["spans"]),
                status=status,
                basis=link["evidence"],
                role=role,
            )
    for ref in anchors:
        if ref not in present:
            _gap(builder, scheme, ref, "unresolved", "No checked reader correspondence")
    return scheme, len(anchors) != len(present) or any(
        link["status"] in GAPS for link in links
    )


def _gap(builder, scheme, ref, status, reason, role="word_lines"):
    for kind in (role, "notes"):
        builder.add(
            "passage",
            scheme=scheme,
            reference_key=ref,
            role=kind,
            piece=0,
            reference_ordinal=reader_orders()[ref],
            native_order=reader_orders()[ref],
            mapping_state=status,
            mapping_basis=METHOD,
            coverage_state="missing" if status == "missing" else "unresolved",
            gap_reason=reason,
        )


def _indexes(builder, hits, book):
    namespaces = []
    header = {"base_stream": book.base_stream, "metadata": book.metadata}
    for stream in book.metadata["inputs"]:
        for kind, qualifier in _qualifiers(stream, header):
            for family in ("word", "form", "lemma", "grammar"):
                # Coverage declarations in an edition map do not establish that
                # every word has analysis. Missing analyses remain explicit.
                complete = family == "word" and kind == "base"
                namespaces.append(
                    {
                        "family": family,
                        "language": "greek",
                        "method_version": METHOD,
                        "qualifier_kind": kind,
                        "qualifier_id": qualifier,
                        "state": "available" if complete else "partial",
                        "gap_reason": None
                        if complete
                        else "Source coverage or attributed analysis is incomplete",
                        "extent": book.metadata["coverage"][stream],
                        "normalization_rule": GREEK.normalization_rule
                        if family in ("word", "form")
                        else "source-exact/1",
                        "tokenizer_version": GREEK.tokenizer_version,
                        "analysis_basis": builder.source.revision,
                        "index_encoding": "direct-positions/1",
                        "component_ids": [builder.source.component_id],
                    }
                )
    for (kind, qualifier, family, key), positions in sorted(hits.items()):
        for ordinal, data in enumerate(position_pages(positions, MAX_PAGE_HITS)):
            builder.add(
                "exact_key",
                family=family,
                language="greek",
                key=key,
                method_version=METHOD,
                qualifier_kind=kind,
                qualifier_id=qualifier,
                ordinal=ordinal,
                kind="positions",
                coverage_state="available",
                positions=data,
                hit_count=len(data) // POSITION.size,
            )
    return namespaces


def edition_candidate(source, original, book_id, base_stream, storage=None):
    """Compose the direct stages for a checked edition-amalgam candidate."""
    if source.format != METHOD:
        raise RecordError("Unsupported direct amalgam format")
    book = read_book(original, book_id, base_stream)
    shards = split_edition_shards(original, book_id, base_stream)
    builder = DirectBuilder(source, storage)
    native, hits = _native_records(builder, shards, book)
    _native_passages(builder, native)
    scheme, partial = _reader_passages(builder, book, native)
    builder.route(source.coordinate, book_id, "available")
    builder.route(
        scheme,
        book_id,
        "partial" if partial else "available",
        "Reader correspondence gaps" if partial else None,
    )
    return builder.finish(
        reader_scheme=scheme,
        capabilities=(
            "source_context",
            "reader_reference",
            "word_exact",
            "form_exact",
            "lemma_exact",
            "grammar_exact",
        ),
        coverage={
            "exact_keys": _indexes(builder, hits, book),
            "reference": {"state": "partial" if partial else "available"},
        },
        state="partial" if partial else "available",
        reason="Reader correspondence gaps" if partial else None,
    )
