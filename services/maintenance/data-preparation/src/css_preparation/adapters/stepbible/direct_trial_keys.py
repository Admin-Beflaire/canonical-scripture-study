"""Compact D1 occurrence pages using the existing tagged-text search rules."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
import struct
from typing import Sequence

from ...prepare.records import RecordError
from .prepare import Verse
from .rules import RULES, analyses, grammar_keys
from .source import Component

POSITION_FORMAT = "native-verse-row-token/u32-u16-u16-be/1"
POSITION = struct.Struct(">IHH")
MAX_PAGE_BYTES = 256 * 1024
Position = tuple[int, int, int]
Key = tuple[str, str, str]


@dataclass(frozen=True)
class KeyPage:
    family: str
    language: str
    key: str
    ordinal: int
    positions: bytes
    hit_count: int


def _owner(verse: Verse, start: int, end: int) -> tuple[int, int]:
    matches = [
        (index, span[0])
        for index, span in enumerate(verse.ranges)
        if span is not None and span[0] <= start and end <= span[1]
    ]
    if len(matches) != 1:
        raise RecordError("Candidate token is not in exactly one base-text word row")
    return matches[0]


def _language(word, alternatives, component: Component) -> str:
    if alternatives:
        return alternatives[0].grammar["language"]
    if component.source.language == "hebrew" and word.cells[4].startswith("A"):
        return "aramaic"
    return component.source.language


def _token_keys(verse: Verse, component: Component, start: int, end: int):
    row, offset = _owner(verse, start, end)
    word = verse.words[row]
    rule = RULES[component.source.language]
    normalized = rule.normalize(verse.text[start:end])
    alternatives = analyses(
        word,
        component.source.language,
        f"{verse.unit_id}:{start}:{end}",
        component.analysis_revision_id,
        component.source.provider,
        component.source.analysis_basis,
        (start - offset, end - offset),
    )
    language = _language(word, alternatives, component)
    keys = {("word", language, normalized)}
    if alternatives:
        keys.add(("form", language, "form:" + normalized))
    for alternative in alternatives:
        lang = alternative.grammar["language"]
        keys.add(("lemma", lang, "lemma:" + alternative.lemma_id))
        keys.update(("grammar", lang, key) for key in grammar_keys(alternative))
    return row, keys, bool(alternatives)


def _collect(verses: Sequence[Verse], component: Component):
    rule = RULES[component.source.language]
    hits: dict[Key, list[Position]] = defaultdict(list)
    incomplete = 0
    for native_ordinal, verse in enumerate(verses):
        row_tokens: dict[int, int] = defaultdict(int)
        for start, end in rule.tokenize(verse.text):
            row, keys, analysed = _token_keys(verse, component, start, end)
            token = row_tokens[row]
            row_tokens[row] += 1
            if not analysed:
                incomplete += 1
            position = (native_ordinal, row, token)
            for key in keys:
                hits[key].append(position)
    return hits, incomplete


def key_pages(
    verses: Sequence[Verse],
    component: Component,
    *,
    max_page_bytes: int = MAX_PAGE_BYTES,
) -> tuple[tuple[KeyPage, ...], int]:
    """Per book, one ordered tuple per matching base-text token/key; never per analysis."""
    if not POSITION.size <= max_page_bytes <= MAX_PAGE_BYTES:
        raise RecordError("Invalid candidate position page limit")
    per_page = max_page_bytes // POSITION.size
    hits, incomplete = _collect(verses, component)
    result = []
    for (family, language, key), positions in sorted(hits.items()):
        if positions != sorted(set(positions)):
            raise RecordError("Candidate word positions are duplicate or out of order")
        for ordinal, start in enumerate(range(0, len(positions), per_page)):
            page = positions[start : start + per_page]
            try:
                payload = b"".join(POSITION.pack(*position) for position in page)
            except struct.error as error:
                raise RecordError(
                    "Candidate word position exceeds the tuple format"
                ) from error
            result.append(KeyPage(family, language, key, ordinal, payload, len(page)))
    return tuple(result), incomplete


def decode_positions(payload: bytes) -> tuple[Position, ...]:
    if not payload or len(payload) % POSITION.size:
        raise RecordError("Invalid candidate word position payload")
    result = tuple(POSITION.iter_unpack(payload))
    if result != tuple(sorted(set(result))):
        raise RecordError("Candidate word positions are duplicate or out of order")
    return result
