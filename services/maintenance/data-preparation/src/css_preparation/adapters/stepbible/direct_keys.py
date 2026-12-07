"""Compact D1 occurrence pages using the existing tagged-text search rules."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from css_shared.direct_positions import MAX_PAGE_HITS, POSITION, position_pages
from typing import Sequence

from ...prepare.records import RecordError
from .prepare import Verse
from .rules import RULES, analyses, grammar_keys
from .source import Component

POSITION_FORMAT = "direct-positions/1"
Position = tuple[int, int, int, int, int]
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
        keys.add(("form", language, normalized))
    for alternative in alternatives:
        lang = alternative.grammar["language"]
        keys.add(("lemma", lang, alternative.lemma_id))
        keys.update(
            ("grammar", lang, key.split(":", 2)[2]) for key in grammar_keys(alternative)
        )
    return row, keys, bool(alternatives)


def _collect(verses: Sequence[Verse], component: Component):
    rule = RULES[component.source.language]
    hits: dict[Key, list[Position]] = defaultdict(list)
    incomplete = 0
    word_order = 0
    for native_ordinal, verse in enumerate(verses):
        row_tokens: dict[int, int] = defaultdict(int)
        for start, end in rule.tokenize(verse.text):
            row, keys, analysed = _token_keys(verse, component, start, end)
            token = row_tokens[row]
            row_tokens[row] += 1
            if not analysed:
                incomplete += 1
            position = (word_order, native_ordinal, row, 0, token)
            word_order += 1
            for key in keys:
                hits[key].append(position)
    return hits, incomplete, word_order


def key_pages(
    verses: Sequence[Verse],
    component: Component,
    *,
    page_hits: int = MAX_PAGE_HITS,
) -> tuple[tuple[KeyPage, ...], int]:
    """Build only base-text pages; alternative editions are not base occurrences."""
    hits, incomplete, _ = _collect(verses, component)
    return _pages(hits, page_hits), incomplete


def _pages(hits, page_hits):
    result = []
    for (family, language, key), positions in sorted(hits.items()):
        for ordinal, payload in enumerate(position_pages(positions, page_hits)):
            result.append(
                KeyPage(
                    family,
                    language,
                    key,
                    ordinal,
                    payload,
                    len(payload) // POSITION.size,
                )
            )
    return tuple(result)


@dataclass(frozen=True)
class ShardIndex:
    """Local source-stream coordinates; safe to reuse for an unchanged shard."""

    word_count: int
    native_count: int
    hits: dict[Key, list[Position]]
    incomplete: int


def index_verses(verses: Sequence[Verse], component: Component) -> ShardIndex:
    hits, incomplete, word_count = _collect(verses, component)
    return ShardIndex(word_count, len(verses), hits, incomplete)


def merge_shard_indexes(indexes: Sequence[ShardIndex], *, page_hits=MAX_PAGE_HITS):
    """Shift local coordinates, then sort/deduplicate/page the book namespaces.

    Unchanged shard indexes need no new linguistic analysis even when a prior
    shard changes length. Only the affected keys and later positional offsets
    need reconciliation before the next candidate is checked.
    """
    hits: dict[Key, list[Position]] = defaultdict(list)
    words, native, incomplete = 0, 0, 0
    for index in indexes:
        for key, positions in index.hits.items():
            hits[key].extend(
                (order + words, ordinal + native, row, reading, token)
                for order, ordinal, row, reading, token in positions
            )
        words += index.word_count
        native += index.native_count
        incomplete += index.incomplete
    return _pages(hits, page_hits), incomplete
