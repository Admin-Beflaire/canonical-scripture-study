"""Read-only correction proposals on the checked direct operation route."""

from dataclasses import asdict, replace

from ...executor.records import check_record_ref
from ...executor.scope_candidate import save_object_bytes
from ...prepare.direct import DirectBuilder
from ...prepare.evidence import canonical_digest
from ...prepare.records import RecordError
from .direct_checkpoints import (
    combine_analyses,
    index_record,
    reference_record,
    restore_shards,
)
from .direct_correction import prepare_correction
from .direct_lexicons import load_assignments
from .direct_shards import index_book


def _prior(outputs, basis):
    # A previous proposal may supply reusable local analysis only when its
    # resulting basis is the actual eligible active basis. Control separately
    # verifies durable committed outcomes, including after a recovery.
    prior = [
        item
        for item in outputs.get("correct", [])
        if item["batch"]["resulting_basis"] == basis
    ]
    if len(prior) > 1:
        raise RecordError("Ambiguous active correction checkpoint")
    references = list(outputs.get("reference", []))
    indexes = list(outputs.get("index", []))
    for item in outputs.get("correct", []):
        references.append(item["reference"])
        indexes.append(item["index"])
    if prior:
        return prior[0]["shard"], references, indexes
    shards = outputs.get("shard", [])
    if len(shards) != 1:
        raise RecordError("Correction requires one exact prior shard inventory")
    return shards[0], references, indexes


def _input(storage, job):
    request = job["constraints"].get("correction")
    if not isinstance(request, dict) or set(request) != {
        "chapter",
        "expected_sha256",
        "body_ref",
    }:
        raise RecordError("Correction must identify the prior shard and private body")
    data = storage.receipt_store().load(request["body_ref"])
    check_record_ref(request["body_ref"], data)
    return request, data


def correction_payload(
    bound, job, storage, source, outputs, checked, lemma_basis, recheck
):
    request, body = _input(storage, job)
    descriptors, references, indexes = _prior(outputs, source.expected_basis)
    sharded = restore_shards(descriptors, storage)
    analyses = combine_analyses(sharded, references, indexes)
    book = index_book(sharded, bound.component, indexes=analyses)
    result = prepare_correction(
        book,
        analyses,
        bound.component,
        source,
        chapter=request["chapter"],
        expected_sha256=request["expected_sha256"],
        body=body,
        max_records=job["native_extent"]["max_records"],
        assignments=load_assignments(storage, checked),
        lemma_basis=lemma_basis,
        storage=storage,
        verify_preimage=job["kind"] == "quality",
    )
    builder = DirectBuilder(source, storage)
    position = next(
        i
        for i, shard in enumerate(result.book.shards)
        if shard.chapter == request["chapter"]
    )
    shard = result.book.shards[position]
    identity = builder.object(shard.body, header_length=shard.header_length)
    descriptor = asdict(replace(shard, r2_key=builder.objects[identity]["object_key"]))
    del descriptor["body"]
    inventory = {**descriptors, "shards": list(descriptors["shards"])}
    inventory["shards"][position] = descriptor
    local = result.indexes[position]
    payload = {
        **result.payload(),
        "input_digest": canonical_digest(request),
        "shard": inventory,
        "reference": [
            reference_record(local.shard_sha256, local.locators, local.notes)
        ],
        "index": [index_record(local.shard_sha256, local.keys)],
    }
    for row in result.batch.objects:
        data = result.candidate.blobs[row["id"]]
        if job["kind"] == "quality":
            if storage.read_blob(row["object_key"]) != data:
                raise RecordError("Saved correction object differs")
        elif not save_object_bytes(row, data, storage, recheck):
            raise RecordError("Correction object already registered")
    # The independent quality unit rebuilds the same proposal from its exact
    # input and prior basis. It never writes serving records.
    if job["kind"] == "quality":
        wanted = job["constraints"].get("candidate_basis")
        proposals = [
            item
            for item in outputs.get("correct", [])
            if item["batch"]["resulting_basis"] == wanted
        ]
        if len(proposals) != 1 or canonical_digest(proposals[0]) != canonical_digest(
            payload
        ):
            raise RecordError("Correction quality differs from the checked proposal")
        return {
            "candidate_basis": result.batch.resulting_basis,
            "batch_digest": result.batch.digest,
            "input_digest": payload["input_digest"],
        }
    return payload
