"""Compact D1 occurrence pages using the existing tagged-text search rules."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field, replace
from css_shared.direct_positions import MAX_PAGE_HITS
from typing import Sequence

from ...indexes.direct_correction import LocalOccurrences
from ...indexes.direct_rows import (
    INDEX_FAMILIES,
    KeyPage,
    key_pages_from_hits,
)
from ...indexes.lexical_keys import is_strong_key, lemma_key
from .format import join_forms, native_form
from ...prepare.records import RecordError
from .prepare import Verse
from .rules import RULES, analyses, grammar_keys, lemma_analysis
from .source import Component

Position = tuple[int, int, int, int, int]
Key = tuple[str, str, str]


def _owner(verse: Verse, start: int, end: int) -> tuple[int, int]:
    matches = [
        (index, span[0])
        for index, span in enumerate(verse.ranges)
        if span is not None and span[0] <= start and end <= span[1]
    ]
    if len(matches) != 1:
        raise RecordError("Candidate token is not in exactly one source word row")
    return matches[0]


def _language(word, alternatives, component: Component) -> str:
    if alternatives:
        return alternatives[0].grammar["language"]
    if component.source.language == "hebrew" and word.cells[4].startswith("A"):
        return "aramaic"
    return component.source.language


def _token_keys(verse: Verse, component: Component, start: int, end: int, families):
    row, offset = _owner(verse, start, end)
    word = verse.words[row]
    rule = RULES[component.source.language]
    normalized = rule.normalize(verse.text[start:end])
    alternatives = (
        analyses(
            word,
            component.source.language,
            f"{verse.unit_id}:{start}:{end}",
            component.analysis_revision_id,
            component.source.provider,
            component.source.analysis_basis,
            (start - offset, end - offset),
        )
        if families - {"word"}
        else ()
    )
    if not alternatives and component.source.retained and families - {"word"}:
        alternatives = lemma_analysis(
            word,
            f"{verse.unit_id}:{start}:{end}",
            component.analysis_revision_id,
            component.source.provider,
            component.source.analysis_basis,
        )
    language = _language(word, alternatives, component)
    keys = {("word", language, normalized)}
    if alternatives:
        keys.add(("form", language, normalized))
    for alternative in alternatives:
        lang = alternative.grammar["language"]
        keys.add(("lemma", lang, lemma_key(alternative.lemma_id)))
        keys.update(
            ("grammar", lang, key.split(":", 2)[2]) for key in grammar_keys(alternative)
        )
    return (
        row,
        {key for key in keys if key[0] in families},
        families <= {key[0] for key in keys},
    )


def _source_verse(verse, component):
    """For Greek, index every attested row, not just the base reading.

    The native passage and its base-text spans remain unchanged. Variant-only
    rows have their own searchable positions; free-text annotations do not.
    """
    if component.source.language != "greek":
        return verse
    text, ranges = join_forms(
        (native_form(word, "greek") for word in verse.words), "greek"
    )
    return replace(verse, text=text, ranges=ranges)


def _collect(
    verses: Sequence[Verse],
    component: Component,
    families=INDEX_FAMILIES,
    assignments=None,
):
    rule = RULES[component.source.language]
    hits: dict[Key, list[Position]] = defaultdict(list)
    incomplete = 0
    word_order = 0
    lemma_notes = defaultdict(dict)
    for native_ordinal, original in enumerate(verses):
        verse = _source_verse(original, component)
        row_tokens: dict[int, int] = defaultdict(int)
        for start, end in rule.tokenize(verse.text):
            row, keys, analysed = _token_keys(verse, component, start, end, families)
            token = row_tokens[row]
            row_tokens[row] += 1
            if families - {"word"} and not analysed:
                incomplete += 1
            position = (word_order, native_ordinal, row, 0, token)
            word_order += 1
            for key in keys:
                family, language, value = key
                link = (
                    assignments.get(value)
                    if assignments
                    and family == "lemma"
                    and language == "greek"
                    and not is_strong_key(value)
                    else None
                )
                if link is not None:
                    # Keep attribution in existing verse notes, not another D1 index.
                    lemma_notes[verse.unit_id][value] = link
                    key = (family, language, link["key"])
                hits[key].append(position)
    notes = {
        unit: [links[key] for key in sorted(links)]
        for unit, links in lemma_notes.items()
    }
    return hits, incomplete, word_order, notes


def key_pages(
    verses: Sequence[Verse],
    component: Component,
    *,
    page_hits: int = MAX_PAGE_HITS,
) -> tuple[tuple[KeyPage, ...], int]:
    """Build one set of source-row pages, including distinct variant rows."""
    hits, incomplete, _, _ = _collect(verses, component)
    return key_pages_from_hits(hits, page_hits), incomplete


@dataclass(frozen=True)
class ShardIndex(LocalOccurrences):
    """Local source-stream coordinates; safe to reuse for an unchanged shard."""

    incomplete: int
    families: frozenset[str] = INDEX_FAMILIES
    lemma_notes: dict = field(default_factory=dict)


def index_verses(
    verses: Sequence[Verse],
    component: Component,
    *,
    families=INDEX_FAMILIES,
    assignments=None,
) -> ShardIndex:
    """Build only the requested index families, sharing token analysis in one call."""
    families = frozenset(families)
    if not families or not families <= INDEX_FAMILIES:
        raise RecordError("Unknown or empty index family selection")
    hits, incomplete, word_count, notes = _collect(
        verses, component, families, assignments
    )
    return ShardIndex(word_count, len(verses), hits, incomplete, families, notes)


def extend_shard_index(previous: ShardIndex, added: ShardIndex) -> ShardIndex:
    """Combine disjoint family analyses of the same verified shard and method."""
    if (previous.word_count, previous.native_count) != (
        added.word_count,
        added.native_count,
    ) or previous.families & added.families:
        raise RecordError("Cannot combine conflicting local indexes")
    return ShardIndex(
        previous.word_count,
        previous.native_count,
        {**previous.hits, **added.hits},
        max(previous.incomplete, added.incomplete),
        previous.families | added.families,
        {**previous.lemma_notes, **added.lemma_notes},
    )


def merge_shard_indexes(indexes: Sequence[ShardIndex], *, page_hits=MAX_PAGE_HITS):
    """Shift local coordinates, then sort/deduplicate/page the book namespaces.

    Unchanged shard indexes need no new linguistic analysis even when a prior
    shard changes length. Only the affected keys and later positional offsets
    need reconciliation before the next candidate is checked.
    """
    hits: dict[Key, list[Position]] = defaultdict(list)
    words, native, incomplete = 0, 0, 0
    if indexes and any(index.families != indexes[0].families for index in indexes):
        raise RecordError("Shard indexes have different family coverage")
    for index in indexes:
        for key, positions in index.hits.items():
            hits[key].extend(
                (order + words, ordinal + native, row, reading, token)
                for order, ordinal, row, reading, token in positions
            )
        words += index.word_count
        native += index.native_count
        incomplete += index.incomplete
    return key_pages_from_hits(hits, page_hits), incomplete
