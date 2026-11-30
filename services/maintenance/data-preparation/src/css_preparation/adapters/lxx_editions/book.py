"""Read the reviewed edition TSV and project it onto native verse coordinates."""

from collections import defaultdict
from dataclasses import dataclass
from itertools import groupby
import json

from ...prepare.evidence import AnnotationSpec, NativeText, SpanSpec
from ...prepare.records import RecordError
from ..stepbible.rules import RULES

FORMAT = "lxx-editions/1"
COORDINATES = "lxx-editions-unicode/1"
COLUMN_NAMES = (
    "word_id",
    "anchor_id",
    "match_form",
    "editions_json",
    "absences_json",
    "lemma",
    "morphology",
    "strongs",
    "tag_origin",
)
GREEK = RULES["greek"]


@dataclass(frozen=True)
class Row:
    word_id: str
    anchor_id: str
    readings: list[dict]
    absences: list[dict]
    tags: dict


@dataclass(frozen=True)
class Book:
    metadata: dict
    base_stream: str
    text: NativeText
    spans: dict[str, list[SpanSpec]]
    notes: dict[str, list[AnnotationSpec]]
    word_spans: dict[tuple[str, str], tuple[str, int, int]]
    tags: dict[tuple[str, int, int], dict]

    def select(self, unit_ids: list[str]) -> NativeText:
        units = set(unit_ids)
        selected = tuple(
            (unit, text) for unit, text in self.text.units if unit in units
        )
        if list(unit for unit, _ in selected) != unit_ids:
            raise RecordError(
                "Edition recipe units must match the original's native order"
            )
        bases = self.text.scalar_bases()
        return NativeText(
            COORDINATES,
            selected,
            order_bases=tuple(bases[unit] for unit in unit_ids),
        )


def _decode_row(line: str, inputs: dict) -> Row:
    word_id, anchor, match, editions, absences, *tags = line.split("\t")
    readings = json.loads(editions)
    missing = json.loads(absences)
    if (
        not word_id
        or not isinstance(readings, list)
        or not readings
        or not isinstance(missing, list)
    ):
        raise RecordError("Invalid edition row")
    for reading in readings:
        form = reading["form"]
        if (
            reading["stream_key"] not in inputs
            or not reading["native_ref"]
            or not reading["evidence"]
            or type(reading["native_order"]) is not int
            or reading["native_order"] < 1
            or not form
            or list(GREEK.tokenize(form)) != [(0, len(form))]
            or GREEK.normalize(form) != match
        ):
            raise RecordError("Invalid edition attestation or Greek match key")
    for absence in missing:
        if (
            absence["stream_key"] not in inputs
            or not absence["native_ref"]
            or not absence["evidence"]
        ):
            raise RecordError(
                "Checked absence needs a stream, native reference and evidence"
            )
    return Row(
        word_id,
        anchor,
        readings,
        missing,
        {
            key: value
            for key, value in zip(COLUMN_NAMES[5:], tags, strict=True)
            if value
        },
    )


def _read(data: bytes) -> tuple[dict, list[Row]]:
    try:
        format_line, metadata_line, columns, *rows = data.decode("utf-8").splitlines()
        if (
            format_line != f"# format\t{FORMAT}"
            or not metadata_line.startswith("# metadata\t")
            or tuple(columns.split("\t")) != COLUMN_NAMES
        ):
            raise RecordError("Unsupported LXX edition TSV format")
        metadata = json.loads(metadata_line.split("\t", 1)[1])
        return metadata, [_decode_row(line, metadata["inputs"]) for line in rows]
    except (AttributeError, KeyError, TypeError, ValueError) as error:
        if isinstance(error, RecordError):
            raise
        raise RecordError("Malformed edition TSV") from error


def _base_units(rows: list[Row], base_stream: str, book: str) -> dict[str, str]:
    anchors, orders, ids = {}, set(), set()
    for row in rows:
        if row.word_id in ids:
            raise RecordError("Duplicate edition word ID")
        ids.add(row.word_id)
        for reading in row.readings:
            stream, order = reading["stream_key"], reading["native_order"]
            if (stream, order) in orders:
                raise RecordError("Duplicate native order in edition stream")
            orders.add((stream, order))
            if stream != base_stream:
                continue
            ref = reading["native_ref"]
            if (
                row.anchor_id != row.word_id
                or not ref.startswith(f"{book}.")
                or row.word_id in anchors
            ):
                raise RecordError("Base edition reading lacks its native anchor")
            anchors[row.word_id] = ref
    if not anchors:
        raise RecordError("Edition TSV contains no configured base text")
    return anchors


def _by_verse(rows: list[Row], anchors: dict[str, str]) -> dict[str, list[Row]]:
    verses = {unit: [] for unit in dict.fromkeys(anchors.values())}
    nearest = next(iter(verses))
    for row in rows:
        if row.anchor_id:
            if row.anchor_id not in anchors:
                raise RecordError("Edition row names an unknown anchor")
            nearest = anchors[row.anchor_id]
        verses[nearest].append(row)
    return verses


def _streams(rows: list[Row]) -> dict[tuple[str, str], list[tuple[int, Row, dict]]]:
    streams = defaultdict(list)
    for row in rows:
        for reading in row.readings:
            key = (reading["stream_key"], reading["native_ref"])
            streams[key].append((reading["native_order"], row, reading))
    for readings in streams.values():
        readings.sort(key=lambda item: item[0])
    return streams


def _word_entries(
    unit: str, start: int, readings: list[tuple[int, Row, dict]], offsets: dict
) -> list[dict]:
    words = []
    for _, row, reading in readings:
        end = start + len(reading["form"])
        offsets[(reading["stream_key"], row.word_id)] = (unit, start, end)
        words.append(
            {
                **reading,
                **row.tags,
                "word_id": row.word_id,
                "anchor_id": row.anchor_id,
                "start": start,
                "end": end,
            }
        )
        start = end + 1
    return words


def _rahlfs_node(word: dict) -> int | None:
    stream = word["stream_key"]
    prefix = f"{stream}:"
    if not stream.startswith("ra:") or not word["word_id"].startswith(prefix):
        return None
    node = word["word_id"][len(prefix) :]
    if not node.isascii() or not node.isdecimal():
        return None
    if word["evidence"] != f"tf/1935/word.tf#node-{node}":
        return None
    return int(node)


def _kaige_evidence(words: list[dict], offset: int) -> dict:
    runs = []
    for labels, group in groupby(words, lambda word: word.get("kaige", [])):
        group = list(group)
        runs.append(
            {
                "start": group[0]["start"] - offset,
                "end": group[-1]["end"] - offset,
                "labels": labels,
            }
        )
    if len(runs) == 1:
        return {"kaige": runs[0]["labels"]} if runs[0]["labels"] else {}
    return {"kaige_ranges": [run for run in runs if run["labels"]]}


def _word_evidence(
    words: list[dict], first_node: int | None, shared_spelling: set[str]
) -> list[dict]:
    """Keep exceptional word evidence; regular Rahlfs citations follow the verse's first node."""
    offset = words[0]["start"]
    first_order = words[0]["native_order"]
    entries = []
    for i, word in enumerate(words):
        special = {key: word[key] for key in ("manuscripts", "subverse") if key in word}
        regular_node = first_node is not None and _rahlfs_node(word) == first_node + i
        if not regular_node:
            special.update(word_id=word["word_id"], evidence=word["evidence"])
        if word["anchor_id"] != word["word_id"] or word["word_id"] in shared_spelling:
            special.update(anchor_id=word["anchor_id"], word_id=word["word_id"])
        if word["native_order"] != first_order + i:
            special["native_order"] = word["native_order"]
        if special:
            entries.append(
                {
                    "start": word["start"] - offset,
                    "end": word["end"] - offset,
                    "native_order": word["native_order"],
                    **special,
                }
            )
    return entries


def _edition_note(
    edition: dict,
    words: list[dict],
    shared_spelling: set[str],
) -> dict:
    first_node = _rahlfs_node(words[0])
    entries = _word_evidence(words, first_node, shared_spelling)
    return {
        **edition,
        "first_word_order": words[0]["native_order"],
        **({"first_word_node": first_node} if first_node is not None else {}),
        **_kaige_evidence(words, words[0]["start"]),
        **({"words": entries} if entries else {}),
    }


def _verse(
    unit: str,
    rows: list[Row],
    metadata: dict,
    base: str,
    offsets: dict,
    tags: dict,
) -> tuple[str, list[SpanSpec], list[AnnotationSpec]]:
    readings = _streams(rows)
    main = readings.pop((base, unit), [])
    if not main:
        raise RecordError("Base edition verse has no wording")
    spelling_variants = {
        row.word_id for row in rows if len({word["form"] for word in row.readings}) > 1
    }
    bodies, spans, editions = [], [], []
    offset = 0
    for (stream, ref), words in [((base, unit), main), *readings.items()]:
        text = " ".join(entry["form"] for _, _, entry in words)
        details = {
            **metadata["inputs"][stream],
            "stream_key": stream,
            "native_ref": ref,
            "coverage": metadata["coverage"][stream],
        }
        entries = _word_entries(unit, offset, words, offsets)
        for word in entries:
            if word.get("tag_origin") and (word.get("lemma") or word.get("strongs")):
                tags[(unit, word["start"], word["end"])] = word
        note = _edition_note(details, entries, spelling_variants)
        is_base = stream == base
        if not is_base:
            if text == bodies[0]:
                note["agrees_with_base"] = True
            else:
                note["wording"] = text
        spans.append(
            SpanSpec(
                unit if is_base else f"{unit}:{stream}:{ref}",
                "verse" if is_base else "edition_verse",
                ref,
                ((unit, offset, offset + len(text)),),
                "extracted",
                {"edition_index": len(editions)},
                None if is_base else unit,
            )
        )
        editions.append(note)
        offset += len(text) + 1
        bodies.append(text)
    absences = [
        {**absence, "word_id": row.word_id, "anchor_id": row.anchor_id}
        for row in rows
        for absence in row.absences
    ]
    absent_streams = set(metadata["inputs"]) - {note["stream_key"] for note in editions}
    notes = [
        AnnotationSpec(
            f"{unit}:editions",
            unit,
            "textual_variants",
            metadata["dataset"],
            {"format": FORMAT},
            {
                "editions": editions,
                **({"absences": absences} if absences else {}),
                **(
                    {
                        "unavailable_editions": {
                            stream: {
                                **metadata["inputs"][stream],
                                "coverage": metadata["coverage"][stream],
                            }
                            for stream in sorted(absent_streams)
                        }
                    }
                    if absent_streams
                    else {}
                ),
            },
        )
    ]
    body = " ".join(bodies)
    if len(bodies) > 1:
        spans.append(
            SpanSpec(
                f"{unit}:alignment",
                "edition_alignment",
                unit,
                ((unit, 0, len(body)),),
                "extracted",
                {},
            )
        )
    return body, spans, notes


def read_book(data: bytes, book: str, base_stream: str) -> Book:
    metadata, rows = _read(data)
    if (
        metadata["book"] != book
        or base_stream not in metadata["inputs"]
        or set(metadata["inputs"]) != set(metadata["coverage"])
    ):
        raise RecordError("Edition book identity or coverage differs from its recipe")
    anchors = _base_units(rows, base_stream, book)
    spans, notes, offsets, tags, units = {}, {}, {}, {}, []
    for unit, words in _by_verse(rows, anchors).items():
        body, spans[unit], notes[unit] = _verse(
            unit, words, metadata, base_stream, offsets, tags
        )
        units.append((unit, body))
    return Book(
        metadata,
        base_stream,
        NativeText(COORDINATES, tuple(units)),
        spans,
        notes,
        offsets,
        tags,
    )
