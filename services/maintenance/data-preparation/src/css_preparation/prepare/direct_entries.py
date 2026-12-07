"""Direct entry, statement and source-package construction.

Keep source evidence in immutable objects and only its exact lookup keys
and verified locators in D1. No legacy output or posting file is produced.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import asdict
import json

from ..adapters.character_statement import parse_statement
from ..indexes.lexical_keys import LEXICON_KEY_METHOD, lexicon_lemmas
from .direct import DirectBuilder, ScopeInput
from .records import RecordError


def json_line(value):
    return (
        json.dumps(
            value,
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
            allow_nan=False,
        )
        + "\n"
    ).encode("utf-8")


def entry_keys(entry, capability):
    """Retain exact IDs, extended homonyms and explicit bare-key resolution."""
    lookup = entry.lookup
    if capability == "lexicon_entry":
        fields = ("extended_strongs", "strong_base", "bdb_id")
    elif capability == "grammar_expansion":
        fields = ("code",)
    elif capability == "proper_name":
        fields = ("disambiguated_strong", "extended_strongs")
    else:
        raise RecordError("Unsupported aid capability")
    lemmas = lexicon_lemmas(entry) if capability == "lexicon_entry" else set()
    return (
        {entry.entry_id}
        | lemmas
        | {
            lookup[field]
            for field in fields
            if isinstance(lookup.get(field), str) and lookup[field]
        }
    )


def entry_language(entry, default):
    """Use explicit source language or the source's Strong numbering family."""
    lookup = entry.lookup
    if entry.work == "TIPNR":
        # H identifies the Hebrew/Aramaic Strong numbering family, not a
        # linguistic judgement about the named person or place.
        return "greek" if lookup["disambiguated_strong"].startswith("G") else "hebrew"
    if lookup.get("language") in ("arc", "aram", "aramaic"):
        return "aramaic"
    if lookup.get("language") in ("he", "heb", "hebrew"):
        return "hebrew"
    if entry.work == "TBESH" and (lookup.get("morphology") or "").startswith("A:"):
        return "aramaic"
    if entry.work == "TEHMC" and lookup["code"].startswith("A:"):
        return "aramaic"
    return default


def _key_method(capability, source_format):
    return LEXICON_KEY_METHOD if capability == "lexicon_entry" else source_format


def aid_shard(entries):
    """One complete native partition, with all metadata and exact wording."""
    if not entries or len({entry.entry_id for entry in entries}) != len(entries):
        raise RecordError("Aid partition is empty or contains duplicate entry IDs")
    return b"".join(json_line(asdict(entry)) for entry in entries)


def index_aid_shard(builder, data, capability, language, unit, start_order=0):
    """Index the saved shard independently of acquisition and source parsing."""
    from ..adapters.language_aid_entries import AidEntry

    identity = builder.object(data)
    offsets = defaultdict(int)
    # Across partitions the caller uses one ordinal map to avoid collisions.
    for row in builder.records["exact_key"]:
        key = (row["language"], row["key"])
        offsets[key] = max(offsets[key], row["ordinal"] + 1)
    byte_start = 0
    scalar_start = 0
    order = start_order - 1
    for order, line in enumerate(data.splitlines(keepends=True), start_order):
        entry = AidEntry(**json.loads(line))
        end = scalar_start + len(entry.body)
        ref = builder.reference((unit, scalar_start, end))
        locator = builder.range(identity, byte_start, len(line))
        builder.add(
            "passage",
            scheme=builder.source.coordinate,
            reference_key=entry.entry_id,
            role="body",
            piece=0,
            reference_ordinal=order,
            native_order=order,
            native_ref_json=ref,
            mapping_state="exact",
            mapping_basis=builder.source.format,
            coverage_state="available",
            **locator,
        )
        lang = entry_language(entry, language)
        for key in sorted(entry_keys(entry, capability)):
            builder.add(
                "exact_key",
                family=capability,
                language=lang,
                key=key,
                method_version=_key_method(capability, builder.source.format),
                ordinal=offsets[(lang, key)],
                kind="entry",
                coverage_state="available",
                native_ref_json=ref,
                **locator,
            )
            offsets[(lang, key)] += 1
        byte_start += len(line)
        scalar_start = end + 1
    return order + 1


def aid_candidate(source: ScopeInput, partitions, capability, language, storage=None):
    """Build entry indexes across the declared extent, preserving separate homonyms."""
    builder = DirectBuilder(source, storage)
    order = 0
    seen = set()
    for unit, data in partitions:
        if unit in seen or not data:
            raise RecordError("Duplicate or empty aid partition")
        seen.add(unit)
        order = index_aid_shard(builder, data, capability, language, unit, order)
    if not seen:
        raise RecordError("Aid scope has no prepared partitions")
    namespace = {
        "family": capability,
        "language": language,
        "method_version": _key_method(capability, source.format),
        "state": "available",
        "extent": sorted(seen),
        "normalization_rule": "source-exact/1",
        "tokenizer_version": "entry/1",
        "analysis_basis": source.revision,
        "index_encoding": "entry-range/1",
        "component_ids": [source.component_id],
    }
    return builder.finish(
        capabilities=("source_context", capability),
        coverage={
            "exact_keys": [
                {**namespace, "language": lang}
                for lang in sorted({row["language"] for row in builder.records["exact_key"]})
            ],
            "reference": {"state": "available"},
        },
    )


def statement_candidate(source: ScopeInput, original: bytes, storage=None):
    statement = parse_statement(original)
    if (
        statement["status"] != "approved"
        or not statement["owner_approval_ref"]
        or not isinstance(statement["scripture_basis"], list)
        or not statement["scripture_basis"]
    ):
        raise RecordError(
            "Statement lacks the recorded owner approval or Scripture basis"
        )
    builder = DirectBuilder(source, storage)
    data = json_line(statement)
    identity = builder.object(data)
    builder.add(
        "scope_statement",
        name=statement["name"],
        version=statement["version"],
        approval_ref=statement["owner_approval_ref"],
        scriptural_basis_json=statement["scripture_basis"],
        native_ref_json=builder.reference(("statement", 0, len(statement["wording"]))),
        **builder.range(identity, 0, len(data)),
    )
    return builder.finish(capabilities=("character_statement",))


def package_candidate(source: ScopeInput, package, resolve, storage=None):
    """A package contains source references, never an interpretation or past answer.

    Resolve held entries against the current checked source dependency. Refuse
    stale evidence instead of serving a formerly valid reference.
    """
    if set(package) != {"subject", "entries"} or not package["subject"]:
        raise RecordError("Invalid source-only package shape")
    builder = DirectBuilder(source, storage)
    builder.add("scope_package", subject=package["subject"])
    for ordinal, entry in enumerate(package["entries"]):
        kind = entry.get("kind")
        keys = {"kind", "attribution"}
        keys |= (
            {"target_scope_id", "target_dependency_id", "native_ref_json"}
            if kind == "held"
            else {"external_locator"}
        )
        if (
            kind not in ("held", "external", "not_held")
            or set(entry) != keys
            or not entry["attribution"]
        ):
            raise RecordError("Invalid source-only package entry")
        if kind == "held" and not resolve(entry):
            raise RecordError("Held package entry is not current checked evidence")
        builder.add("package_entry", ordinal=ordinal, **entry)
    return builder.finish(capabilities=("study_package",))
