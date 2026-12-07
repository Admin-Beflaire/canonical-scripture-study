"""Replace the exact occurrence pages affected by one changed native range.

The caller supplies the previous checked pages of affected keys and the old
and new local shard analyses. No other source shard is read or reanalysed.
The resulting page changes are a candidate for Control, not a transaction.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Mapping, Sequence

from css_shared.direct_positions import (
    MAX_PAGE_HITS,
    POSITION,
    decode_positions,
    position_pages,
)

from ..prepare.records import RecordError

Position = tuple[int, int, int, int, int]
Key = tuple[str, str, str]
Pages = tuple[bytes, ...]


@dataclass(frozen=True)
class LocalOccurrences:
    word_count: int
    native_count: int
    hits: Mapping[Key, Sequence[Position]]


@dataclass(frozen=True)
class PositionChange:
    """Only keys whose exact stored pages differ; empty new pages mean delete."""

    key: Key
    previous: Pages
    replacement: Pages


def _positions(pages: Pages) -> tuple[Position, ...]:
    values = tuple(
        position
        for page in pages
        for position in decode_positions(page, len(page) // POSITION.size)
    )
    if any(a >= b for a, b in zip(values, values[1:], strict=False)):
        raise RecordError("Previous key pages are not strictly ordered")
    return values


def _absolute(values, word_start, native_start):
    return {
        (word + word_start, native + native_start, row, reading, token)
        for word, native, row, reading, token in values
    }


def _replace(positions, old, new, key, word_start, native_start):
    word_end = word_start + old.word_count
    native_end = native_start + old.native_count
    word_delta = new.word_count - old.word_count
    native_delta = new.native_count - old.native_count
    actual, kept = set(), []
    for position in positions:
        word, native, row, reading, token = position
        if native_start <= native < native_end:
            if not word_start <= word < word_end:
                raise RecordError("Previous key position crosses shard boundary")
            actual.add(position)
        elif native >= native_end:
            if word < word_end:
                raise RecordError("Previous key order contradicts shard order")
            kept.append(
                (word + word_delta, native + native_delta, row, reading, token)
            )
        elif word >= word_start:
            raise RecordError("Previous key order contradicts shard order")
        else:
            kept.append(position)
    if actual != _absolute(old.hits.get(key, ()), word_start, native_start):
        raise RecordError("Previous shard hits differ from the checked key pages")
    kept.extend(_absolute(new.hits.get(key, ()), word_start, native_start))
    return kept


def affected_keys(old: LocalOccurrences, new: LocalOccurrences) -> set[Key]:
    """The local changed keys; position shifts can additionally affect later keys."""
    return {
        key
        for key in old.hits.keys() | new.hits.keys()
        if old.hits.get(key, ()) != new.hits.get(key, ())
    }


def replace_shard_pages(
    previous: Mapping[Key, Pages],
    old: LocalOccurrences,
    new: LocalOccurrences,
    *,
    word_start: int,
    native_start: int,
    page_hits: int = MAX_PAGE_HITS,
) -> tuple[PositionChange, ...]:
    """Reconcile complete previous pages of all affected keys, and no other keys.

    When the word/native count changes, the caller also includes every key
    with a position after the old shard. Missing previous pages for an absent
    key are explicitly represented by (). A zero-hit key is deleted, not
    replaced by a fabricated empty page.
    """
    required = affected_keys(old, new)
    if not required <= previous.keys():
        raise RecordError("Correction does not name every locally changed key")
    changes = []
    for key, pages in sorted(previous.items()):
        updated = _replace(_positions(pages), old, new, key, word_start, native_start)
        replacement = tuple(position_pages(updated, page_hits))
        if replacement != pages:
            changes.append(PositionChange(key, pages, replacement))
    return tuple(changes)
