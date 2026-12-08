"""Read and audit the candidate serving layout; retain unique non-word evidence."""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
import re

from ...prepare.records import RecordError
from .format import COLUMNS, FormatError, TaggedWord, read_words
from .source import Component

# Zero-based source cells including the original reference/type cell.
KEPT = {
    "tahot": (0, 1, 2, 4, 5, 6, 7, 11),
    "tagnt": (0, 1, 3, 4, 5, 6, 7, 13),
    "lxx": (0, 1, 3, 4, 5, 6, 7, 8, 9, 10),
}
HEADINGS = {
    "lxx": (
        "Eng (Rahlfs) Ref & Type",
        "Greek (transliteration)",
        "dStrongs = Grammar",
        "Dictionary form = Gloss",
        "Editions",
        "Meaning variants",
        "Spelling variants",
        "Edition places",
        "Kaige",
        "Lagarde alternative",
    ),
    "tahot": (
        "Eng (Heb) Ref & Type",
        "Hebrew",
        "Transliteration",
        "dStrongs",
        "Grammar",
        "Meaning Variants",
        "Spelling Variants",
        "Expanded Strong tags",
    ),
    "tagnt": (
        "Word & Type",
        "Greek",
        "dStrongs = Grammar",
        "Dictionary form =  Gloss",
        "editions",
        "Meaning variants",
        "Spelling variants",
        "^ (extra) & v (variant) Notes",
    ),
}
_SUMMARY_REF = re.compile(r"^#(?: |_)([1-4]?[A-Z][A-Za-z0-9]{1,3})\.(\d+)\.(\d+)")
_SUMMARIES = {
    "#_Translation",
    "#_Word+Grammar",
    "#_Word=Grammar",
    "#_Significant variant",
}


@dataclass(frozen=True)
class SummaryNote:
    marker: str
    line: int
    value: str
    column: int


@dataclass(frozen=True)
class ComponentInput:
    lines: tuple[str, ...]
    words: tuple[TaggedWord, ...]
    documentation: bytes
    summary_notes: tuple[SummaryNote, ...]
    audit: dict[str, int]


def clean_row(line: str, source: str) -> bytes:
    cells = line.split("\t")
    if len(cells) != COLUMNS:
        raise RecordError("Candidate word row has the wrong column count")
    if source == "lxx" and any(
        cells[i] for i in range(COLUMNS) if i not in KEPT[source]
    ):
        raise RecordError("LXX row contains unique data outside the declared columns")
    return ("\t".join(cells[i] for i in KEPT[source]) + "\n").encode("utf-8")


def _check_heading(cells: list[str], source: str, number: int) -> None:
    if len(cells) != COLUMNS:
        raise RecordError(f"Unexpected tagged-text column heading at line {number}")
    found = tuple(cells[i] for i in KEPT[source])
    expected = HEADINGS[source]
    # Some TAGNT repeated headings leave the retained notes column unnamed.
    blank_note_heading = source in ("tagnt", "lxx") and found == (*expected[:-1], "")
    if found != expected and not blank_note_heading:
        raise RecordError(f"Unexpected tagged-text column heading at line {number}")


def _summary_marker(line: str) -> str | None:
    match = _SUMMARY_REF.match(line)
    if match is None:
        return None
    return f"{match[1]}.{int(match[2])}.{int(match[3])}"


def inspect_component(data: bytes, component: Component) -> ComponentInput:
    """One parse of the pinned component; reject unknown data-line kinds.

    Documentation is kept once per component, not repeated per chapter. The approved
    repeated wording, translation and word/grammar summaries are not serving rows.
    Nonempty significant-variant summary cells remain attributed candidate notes;
    the book builder reports exact retained-cell matches for later validation.
    """
    source = component.source.key
    if source not in KEPT:
        raise RecordError("Unsupported candidate tagged-text layout")
    try:
        lines = tuple(
            line.removesuffix("\r")
            for line in component.check_original(data).decode("utf-8-sig").split("\n")
        )
        words = tuple(read_words(lines, component.source.language))
    except (UnicodeError, FormatError) as error:
        raise RecordError(
            "Pinned tagged-text component has invalid UTF-8 or word rows"
        ) from error
    if not words:
        raise RecordError("Pinned component contains no word rows")
    return _audit_component(lines, words, source)


def _variant_notes(
    cells: list[str], marker: str | None, number: int
) -> list[SummaryNote]:
    notes = []
    for column, value in enumerate(cells[1:], 1):
        if not value.strip():
            continue
        if marker is None:
            raise RecordError(f"Unplaced variant summary at line {number}")
        notes.append(SummaryNote(marker, number, value, column))
    return notes


def _audit_component(
    lines: tuple[str, ...], words: tuple[TaggedWord, ...], source: str
) -> ComponentInput:
    word_lines = {word.line for word in words}
    documentation, notes, marker, started = [], [], None, False
    audit: Counter[str] = Counter()
    for number, line in enumerate(lines, 1):
        if number in word_lines:
            audit["word_rows"] += 1
            started = True
            continue
        if not line.strip():
            audit["blank"] += 1
            continue
        cells = line.split("\t")
        if cells[0] == HEADINGS[source][0]:
            _check_heading(cells, source, number)
            audit["column_headings"] += 1
            started = True
        elif found := _summary_marker(cells[0]):
            marker, started = found, True
            audit["wording_summaries"] += 1
        elif cells[0] in _SUMMARIES:
            audit[cells[0]] += 1
            started = True
            if cells[0] == "#_Significant variant":
                notes.extend(_variant_notes(cells, marker, number))
        elif not started:
            documentation.append(line.rstrip("\t"))
            audit["documentation_lines"] += 1
        else:
            raise RecordError(f"Unclassified tagged-text data line {number}")
    if not audit["column_headings"]:
        raise RecordError("No verified tagged-text column heading")
    metadata = ("\n".join(documentation) + "\n").encode("utf-8")
    return ComponentInput(lines, words, metadata, tuple(notes), dict(audit))


def shard_words(data: bytes, source: str, language: str) -> tuple[TaggedWord, ...]:
    """Parse only the retained cells of a verified shard, using the source parser.

    This is a layout expansion, not a reconstruction of omitted source content.
    Unknown or missing retained fields are refused.
    """
    try:
        lines = data.decode("utf-8").splitlines()
        expanded = []
        for line in lines:
            values = line.split("\t")
            if len(values) != len(KEPT[source]):
                raise RecordError("Serving word row has the wrong column count")
            cells = [""] * COLUMNS
            for index, value in zip(KEPT[source], values, strict=True):
                cells[index] = value
            expanded.append("\t".join(cells))
        rows = tuple(read_words(expanded, language))
    except (UnicodeError, FormatError) as error:
        raise RecordError("Invalid serving word rows") from error
    if not rows or len(rows) != len(lines):
        raise RecordError("Serving shard contains an unclassified word row")
    return rows
