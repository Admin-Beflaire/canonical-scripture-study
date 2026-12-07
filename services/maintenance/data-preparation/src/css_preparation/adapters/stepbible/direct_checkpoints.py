"""Serialize reusable shard descriptors and local index results, not public data."""

from __future__ import annotations

from dataclasses import asdict, replace

from ...prepare.direct import DirectBuilder
from ...prepare.records import RecordError
from .direct_format import SummaryNote
from .direct_keys import ShardIndex, extend_shard_index, index_verses
from .direct_shards import (
    AnalyzedShard,
    ChapterShard,
    CleanBook,
    Locator,
    ShardedBook,
    Supplement,
    note_records,
    read_shard,
    reference_records,
)


def _supplements(items):
    return tuple(
        Supplement(
            SummaryNote(**item["note"]),
            tuple(item["native_refs"]),
            item["matches_retained_cell"],
        )
        for item in items
    )


def clean_payload(cleaned):
    return {
        "revision": cleaned.revision,
        "book": cleaned.book,
        "documentation": cleaned.documentation.decode("utf-8"),
        "verses": [[ref, data.decode("utf-8")] for ref, data in cleaned.verses],
        "supplements": [asdict(item) for item in cleaned.supplemental_notes],
        "audit": cleaned.audit,
    }


def restore_clean(payload):
    return CleanBook(
        payload["revision"],
        payload["book"],
        payload["documentation"].encode("utf-8"),
        tuple((ref, text.encode("utf-8")) for ref, text in payload["verses"]),
        _supplements(payload["supplements"]),
        payload["audit"],
    )


def save_shards(sharded, source, storage, recheck):
    """Write immutable serving bytes once and return portable checked descriptors."""
    builder = DirectBuilder(source, storage)
    records = []
    for shard in sharded.shards:
        identity = builder.object(shard.body, header_length=shard.header_length)
        row = builder.objects[identity]
        recheck()
        storage.put_blob(row["object_key"], shard.body)
        if storage.read_blob(row["object_key"]) != shard.body:
            raise RecordError("Saved shard differs from source bytes")
        descriptor = asdict(replace(shard, r2_key=row["object_key"]))
        del descriptor["body"]
        records.append(descriptor)
    return {
        "revision": sharded.revision,
        "book": sharded.book,
        "documentation": sharded.documentation.decode("utf-8"),
        "shards": records,
        "supplements": [asdict(item) for item in sharded.supplemental_notes],
        "audit": sharded.audit,
    }


def restore_shards(payload, storage, chapters=None):
    descriptors = payload["shards"]
    if chapters is not None:
        wanted = set(chapters)
        descriptors = [item for item in descriptors if item["chapter"] in wanted]
        if not descriptors or {item["chapter"] for item in descriptors} != wanted:
            raise RecordError("Recipe names an unknown shard")
    return ShardedBook(
        payload["revision"],
        payload["book"],
        payload["documentation"].encode("utf-8"),
        tuple(
            ChapterShard(**item, body=storage.read_blob(item["r2_key"]))
            for item in descriptors
        ),
        _supplements(payload["supplements"]),
        payload["audit"],
    )


def selected_shards(sharded, extent):
    chapters = extent.get("chapters")
    if chapters is None:
        return sharded.shards
    wanted = set(chapters)
    result = tuple(shard for shard in sharded.shards if shard.chapter in wanted)
    if not result or {item.chapter for item in result} != wanted:
        raise RecordError("Recipe names an unknown shard")
    return result


def reference_payload(sharded, component, extent):
    result = []
    for shard in selected_shards(sharded, extent):
        verses = read_shard(shard, component, sharded.book)
        result.append(
            reference_record(
                shard.sha256,
                reference_records(shard, verses, component, sharded.book),
                note_records(verses, component),
            )
        )
    return result


def reference_record(sha256, locators, notes):
    return {
        "sha256": sha256,
        "locators": [asdict(item) for item in locators],
        "notes": notes,
    }


def index_record(sha256, index):
    return {
        "sha256": sha256,
        "word_count": index.word_count,
        "native_count": index.native_count,
        "families": sorted(index.families),
        "incomplete": index.incomplete,
        "lemma_notes": index.lemma_notes,
        "hits": [[key, positions] for key, positions in sorted(index.hits.items())],
    }


def index_payload(sharded, component, extent, families, *, assignments=None):
    result = []
    for shard in selected_shards(sharded, extent):
        verses = read_shard(shard, component, sharded.book)
        index = index_verses(
            verses, component, families=families, assignments=assignments
        )
        result.append(index_record(shard.sha256, index))
    return result


def _restore_index(item):
    return ShardIndex(
        item["word_count"],
        item["native_count"],
        {
            tuple(key): [tuple(position) for position in positions]
            for key, positions in item["hits"]
        },
        item["incomplete"],
        frozenset(item["families"]),
        item["lemma_notes"],
    )


def combine_analyses(sharded, references, indexes):
    """Merge separately prepared families and references only for the same shard."""
    ref_rows = {}
    for items in references:
        for item in items:
            key = item["sha256"]
            if key in ref_rows and ref_rows[key] != item:
                raise RecordError("Conflicting shard reference outputs")
            ref_rows[key] = item
    by_shard = {}
    for items in indexes:
        for item in items:
            key = item["sha256"]
            current = _restore_index(item)
            previous = by_shard.get(key)
            by_shard[key] = (
                current
                if previous is None or previous == current
                else extend_shard_index(previous, current)
            )
    result = []
    for shard in sharded.shards:
        if shard.sha256 not in ref_rows or shard.sha256 not in by_shard:
            raise RecordError("Incomplete shard analysis outputs")
        row = ref_rows[shard.sha256]
        result.append(
            AnalyzedShard(
                shard.sha256,
                by_shard[shard.sha256],
                tuple(Locator(**item) for item in row["locators"]),
                row["notes"],
            )
        )
    return tuple(result)
