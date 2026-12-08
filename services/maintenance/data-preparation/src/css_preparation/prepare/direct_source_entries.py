"""Exact source-level discovery over attributed native text entries.

The source adapter supplies checked native entry IDs and their full context.
Only the existing exact-key records and immutable plain ranges are required.
"""

from collections import defaultdict

from ..indexes.english import AS_WRITTEN, english_words
from .direct import DirectBuilder
from .records import RecordError

METHOD = "source-entry-keys/1"


def source_entry_candidate(source, entries, kind, language, storage=None):
    """Index each exact word and native entry ID once per entry, in source order."""
    if kind not in ("commentary", "background") or source.format != "plain-text/1":
        raise RecordError("Unsupported source entry kind or format")
    builder = DirectBuilder(source, storage)
    seen = set()
    offsets = defaultdict(int)
    for entry_id, text in entries:
        if not entry_id or entry_id in seen or not text:
            raise RecordError("Missing or repeated native source entry")
        seen.add(entry_id)
        body = text.encode("utf-8")
        identity = builder.object(body)
        locator = builder.range(identity, 0, len(body))
        ref = builder.reference((entry_id, 0, len(text)))
        keys = {f"entry:{entry_id}"} | {text[a:b] for a, b in english_words(text)}
        for key in sorted(keys):
            builder.add(
                "exact_key",
                family=kind,
                language=language,
                key=key,
                method_version=METHOD,
                ordinal=offsets[key],
                kind="entry",
                coverage_state="available",
                native_ref_json=ref,
                **locator,
            )
            offsets[key] += 1
    if not seen:
        raise RecordError("No checked source entries")
    namespace = {
        "family": kind,
        "language": language,
        "method_version": METHOD,
        "state": "available",
        "extent": source.scope_id,
        "normalization_rule": AS_WRITTEN,
        "tokenizer_version": "english-letters/1",
        "analysis_basis": source.input_method_digest,
        "index_encoding": "plain-text/1",
        "component_ids": [source.component_id],
    }
    return builder.finish(capabilities=(kind,), coverage={"exact_keys": [namespace]})
