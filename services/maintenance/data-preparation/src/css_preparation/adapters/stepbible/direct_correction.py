"""Prepare one checked chapter correction without rebuilding other word indexes.

The caller supplies the previous verified book and its exact local analyses.
Control owns authorization, input receipt retention and atomic publication.
"""

from collections import defaultdict
from dataclasses import dataclass, replace

from css_shared.direct_positions import POSITION

from ...executor.direct_correction import (
    CorrectionBatch,
    correction_batch,
    verify_correction_preimages,
)
from ...executor.scope_candidate import ScopeCandidate
from ...indexes.direct_correction import affected_keys, replace_shard_pages
from ...indexes.direct_rows import INDEX_FAMILIES, KeyPage
from ...prepare.records import RecordError
from ...validate.direct import check_position_pages, check_ranges
from .direct_candidate import candidate_from_book
from .direct_shards import (
    AnalyzedShard,
    PreparedBook,
    ShardedBook,
    assemble_book,
    digest,
    index_shard,
)


def _replace_pages(pages, indexes, position, replacement):
    old = indexes[position].keys
    new = replacement.keys
    wanted = affected_keys(old, new)
    # Global order coordinates require shifts after a change in token or verse count.
    if (old.word_count, old.native_count) != (new.word_count, new.native_count):
        for later in indexes[position + 1 :]:
            wanted.update(later.keys.hits)
    previous = defaultdict(list)
    kept = []
    for page in pages:
        key = (page.family, page.language, page.key)
        if key in wanted:
            previous[key].append(page.positions)
        else:
            kept.append(page)
    changes = replace_shard_pages(
        {key: tuple(previous[key]) for key in wanted},
        old,
        new,
        word_start=sum(item.keys.word_count for item in indexes[:position]),
        native_start=sum(item.keys.native_count for item in indexes[:position]),
    )
    changed = {item.key: item.replacement for item in changes}
    # Keep untouched pages verbatim, including keys considered but unchanged.
    for key in sorted(wanted):
        for ordinal, data in enumerate(changed.get(key, previous[key])):
            kept.append(KeyPage(*key, ordinal, data, len(data) // POSITION.size))
    return tuple(sorted(kept, key=lambda p: (p.family, p.language, p.key, p.ordinal)))


def _targets(analysis):
    return {
        (item.scheme, item.reference_key, item.native_identity, item.reader_role)
        for item in analysis.locators
    }


@dataclass(frozen=True)
class PreparedCorrection:
    """Reusable corrected evidence and a bounded unpublished record delta."""

    book: PreparedBook
    indexes: tuple[AnalyzedShard, ...]
    candidate: ScopeCandidate
    batch: CorrectionBatch

    def payload(self):
        # New object content must accompany the private proposal, not just its hash.
        return {
            "batch": self.batch.payload(),
            "batch_digest": self.batch.digest,
            "blobs": {
                row["id"]: self.candidate.blobs[row["id"]].decode("utf-8")
                for row in self.batch.objects
            },
        }


def prepare_correction(
    previous: PreparedBook,
    indexes: tuple[AnalyzedShard, ...],
    component,
    source,
    *,
    chapter,
    expected_sha256,
    body,
    max_records,
    assignments=None,
    lemma_basis=None,
    storage=None,
    verify_preimage=False,
):
    """Correct retained word rows in one existing shard, retaining the original header.

    The prior analyses must be verified against the exact prior receipt/method
    before calling. The expected active basis and prior shard digest are required.
    Source-wide revisions and documentation changes use normal preparation.
    """
    if (
        previous.revision != component.revision_id
        or len(indexes) != len(previous.shards)
        or any(
            item.shard_sha256 != shard.sha256 or item.keys.families != INDEX_FAMILIES
            for item, shard in zip(indexes, previous.shards, strict=True)
        )
    ):
        raise RecordError("Correction does not match the checked shard inventory")
    sharded = ShardedBook(
        previous.revision,
        previous.book,
        previous.documentation,
        previous.shards,
        previous.supplemental_notes,
        previous.audit,
    )
    # Check that the local analysis inventory reconstructs the prior references
    # and notes before relying on its offsets. Key bytes come from the checked book.
    checked = assemble_book(
        sharded,
        component,
        indexes,
        previous.keys,
        sum(item.keys.incomplete for item in indexes),
    )
    if checked != previous:
        raise RecordError("Local analyses differ from the checked prior book")
    old = candidate_from_book(
        previous, component, source, storage, lemma_basis=lemma_basis
    )
    if old.basis != source.expected_basis:
        raise RecordError("Correction expected a different prior candidate basis")
    matches = [i for i, shard in enumerate(sharded.shards) if shard.chapter == chapter]
    if len(matches) != 1:
        raise RecordError("Correction must identify one existing chapter")
    position = matches[0]
    shard = sharded.shards[position]
    if (
        shard.sha256 != expected_sha256
        or not isinstance(body, bytes)
        or not body
        or not body.endswith(b"\n")
    ):
        raise RecordError("Correction input or prior shard digest differs")
    payload = shard.body[: shard.header_length] + body
    if payload == shard.body:
        raise RecordError("Correction has no changed source evidence")
    sha = digest(payload)
    revised = replace(
        shard,
        body=payload,
        sha256=sha,
        r2_key=f"direct/{component.revision_id}/{chapter}/{sha}/words.tsv",
    )
    replacement = index_shard(revised, component, sharded.book, assignments=assignments)
    # Retain original summary evidence and its original match attribution.
    # Reference-placement changes need the ordinary staged preparation path.
    before = _targets(indexes[position])
    after = _targets(replacement)
    if before != after:
        raise RecordError("Changed native references require staged source preparation")
    updated = (*indexes[:position], replacement, *indexes[position + 1 :])
    updated_shards = replace(
        sharded,
        shards=(*sharded.shards[:position], revised, *sharded.shards[position + 1 :]),
    )
    keys = _replace_pages(previous.keys, indexes, position, replacement)
    book = assemble_book(
        updated_shards,
        component,
        updated,
        keys,
        sum(item.keys.incomplete for item in updated),
    )
    candidate = candidate_from_book(
        book, component, source, storage, lemma_basis=lemma_basis
    )
    check_position_pages(candidate)
    check_ranges(candidate)
    batch = correction_batch(old, candidate, max_records=max_records)
    if verify_preimage:
        verify_correction_preimages(
            old, batch, storage, {(scheme, ref) for scheme, ref, _, _ in before}
        )
    return PreparedCorrection(book, updated, candidate, batch)
