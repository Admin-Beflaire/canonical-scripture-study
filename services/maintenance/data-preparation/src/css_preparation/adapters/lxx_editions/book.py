"""Read the reviewed edition TSV and project it onto native verse coordinates."""

from collections import defaultdict
from dataclasses import dataclass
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


def _verse(
    unit: str,
    rows: list[Row],
    metadata: dict,
    base: str,
    offsets: dict,
) -> tuple[str, list[SpanSpec], list[AnnotationSpec]]:
    readings = _streams(rows)
    main = readings.pop((base, unit), [])
    if not main:
        raise RecordError("Base edition verse has no wording")
    bodies, spans, editions = [], [], []
    offset = 0
    for (stream, ref), words in [((base, unit), main), *readings.items()]:
        text = " ".join(entry["form"] for _, _, entry in words)
        edition = {
            **metadata["inputs"][stream],
            "stream_key": stream,
            "native_ref": ref,
            "coverage": metadata["coverage"][stream],
        }
        entries = _word_entries(unit, offset, words, offsets)
        editions.append({**edition, "words": entries})
        is_base = stream == base
        spans.append(
            SpanSpec(
                unit if is_base else f"{unit}:{stream}:{ref}",
                "verse" if is_base else "edition_verse",
                ref,
                ((unit, offset, offset + len(text)),),
                "extracted",
                {
                    "edition": edition,
                    "word_evidence": {
                        str(word["start"]): {
                            key: word[key]
                            for key in ("word_id", "evidence", "kaige", "manuscripts")
                            if key in word
                        }
                        for word in entries
                    },
                },
                None if is_base else unit,
            )
        )
        offset += len(text) + 1
        bodies.append(text)
    absences = [
        {**absence, "word_id": row.word_id, "anchor_id": row.anchor_id}
        for row in rows
        for absence in row.absences
    ]
    notes = [
        AnnotationSpec(
            f"{unit}:editions",
            unit,
            "textual_variants",
            metadata["dataset"],
            {"format": FORMAT},
            {
                "editions": editions,
                "absences": absences,
                "coverage": metadata["coverage"],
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
    spans, notes, offsets, units = {}, {}, {}, []
    for unit, words in _by_verse(rows, anchors).items():
        body, spans[unit], notes[unit] = _verse(
            unit, words, metadata, base_stream, offsets
        )
        units.append((unit, body))
    return Book(
        metadata,
        base_stream,
        NativeText(COORDINATES, tuple(units)),
        spans,
        notes,
        offsets,
    )
