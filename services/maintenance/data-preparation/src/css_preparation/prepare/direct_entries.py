"""Direct entry, statement and source-package construction.

Keep source evidence in immutable objects and only its exact lookup keys
and verified locators in D1. No legacy output or posting file is produced.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import asdict
import hashlib
import json

from ..adapters.character_statement import parse_statement
from ..indexes.lexical_keys import LEXICON_KEY_METHOD, lexicon_lemmas
from .evidence import canonical_digest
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


AID_FORMAT = "aid-amalgam/1"
GRAMMAR_KEY_METHOD = "aid-grammar/1"
NAME_KEY_METHOD = "proper-name-keys/1"
_KEY_METHODS = {
    "lexicon_entry": LEXICON_KEY_METHOD,
    "grammar_expansion": GRAMMAR_KEY_METHOD,
    "proper_name": NAME_KEY_METHOD,
}


def entry_language(entry, default):
    lookup = entry.lookup
    if entry.work == "TBESH" and (lookup.get("morphology") or "").startswith("A:"):
        return "aramaic"
    if entry.work == "TEHMC" and lookup["code"].startswith("A"):
        return "aramaic"
    if entry.work.startswith("oshb-") and lookup.get("language") == "arc":
        return "aramaic"
    if entry.work == "TIPNR":
        return "greek" if lookup["disambiguated_strong"][0] == "G" else "hebrew"
    return default


def _grammar_key(entry):
    code = entry.lookup["code"]
    # Tagged Hebrew/Aramaic word analysis removes the initial language marker.
    if entry.work == "TEHMC" and entry.lookup["kind"] == "full":
        if code[:1] in ("H", "A"):
            return code[1:]
    return code


def entry_keys(entry, capability):
    """Preserve native IDs and exact aliases without storing duplicate articles."""
    lookup = entry.lookup
    if capability == "lexicon_entry":
        fields = ("extended_strongs", "strong_base", "bdb_id")
        extra = lexicon_lemmas(entry)
        # The tagged source can supply a native disambiguated Strong identifier.
        # The STEP parser's stable article ID already preserves that exact value.
        if entry.work in ("TBESH", "TBESG", "TFLSJ"):
            extra.add(entry.entry_id.rsplit(":", 1)[-1])
    elif capability == "grammar_expansion":
        fields = ("code",)
        extra = {_grammar_key(entry)}
    elif capability == "proper_name":
        fields = ("disambiguated_strong",)
        extra = set()
    else:
        raise RecordError("Unsupported amalgamated aid family")
    return (
        {entry.entry_id}
        | extra
        | {
            lookup[field]
            for field in fields
            if isinstance(lookup.get(field), str) and lookup[field]
        }
    )


def _group_key(entry, capability):
    if capability == "lexicon_entry":
        return entry.lookup.get("strong_base") or entry.entry_id
    if capability == "proper_name":
        return entry.lookup["disambiguated_strong"]
    return _grammar_key(entry)


def merge_aid_rows(previous, sources, capability, *, removed=()):
    """Replace only the supplied source columns in reusable logical rows.

    Sources are (component_id, source_revision_id, language, entries).
    The input is checked source evidence, never a generated definition.
    Omitted sources are untouched. No empty source column is materialized.
    """
    replaced = set(removed) | {source[0] for source in sources}
    rows = {
        (row["language"], row["key"]): {
            component: column
            for component, column in row["sources"].items()
            if component not in replaced
        }
        for row in previous
    }
    for component, revision, language, entries in sources:
        seen = set()
        for entry in entries:
            if entry.entry_id in seen:
                raise RecordError("Repeated native aid article")
            seen.add(entry.entry_id)
            key = (entry_language(entry, language), _group_key(entry, capability))
            column = rows.setdefault(key, {}).setdefault(
                component, {"source_revision_id": revision, "articles": []}
            )
            if column["source_revision_id"] != revision:
                raise RecordError("Mixed source revisions in one aid column")
            column["articles"].append(
                {
                    **asdict(entry),
                    "keys": sorted(entry_keys(entry, capability)),
                }
            )
    return tuple(
        {"language": language, "key": key, "sources": columns}
        for (language, key), columns in sorted(rows.items())
        if columns
    )


def _shard_key(row):
    # Fixed, content-independent buckets: adding a key never shifts other shards.
    value = json_line([row["language"], row["key"]])
    return f"{row['language']}-{hashlib.sha256(value).hexdigest()[:2]}"


def aid_candidate(source, rows, capability, component_ids, storage=None):
    """One existing exact-key index, with aliases to shared source-attributed rows."""
    builder = DirectBuilder(source, storage)
    if not rows or source.component_id not in component_ids:
        raise RecordError("Aid scope has no prepared rows or registered anchor")
    groups = defaultdict(list)
    for row in rows:
        groups[_shard_key(row)].append(row)
    offsets = defaultdict(int)
    method = _KEY_METHODS[capability]
    languages = set()
    for _, members in sorted(groups.items()):
        members.sort(key=lambda row: row["key"])
        lines = [json_line(row) for row in members]
        identity = builder.object(b"".join(lines))
        start = 0
        for row, line in zip(members, lines, strict=True):
            language = row["language"]
            languages.add(language)
            columns = row["sources"]
            if not columns or not columns.keys() <= set(component_ids):
                raise RecordError("Aid row has unregistered source evidence")
            keys = {
                key
                for column in columns.values()
                for article in column["articles"]
                for key in article["keys"]
            }
            ref = builder.reference(
                (f"{language}:{row['key']}", 0, len(line.decode("utf-8")))
            )
            locator = builder.range(identity, start, len(line))
            for key in sorted(keys):
                ordinal = offsets[(language, key)]
                offsets[(language, key)] += 1
                builder.add(
                    "exact_key",
                    family=capability,
                    language=language,
                    key=key,
                    method_version=method,
                    ordinal=ordinal,
                    kind="entry",
                    coverage_state="available",
                    native_ref_json=ref,
                    **locator,
                )
            start += len(line)
    namespaces = [
        {
            "family": capability,
            "language": language,
            "method_version": method,
            "state": "available",
            "extent": source.scope_id,
            "normalization_rule": "source-exact/1",
            "tokenizer_version": "entry/1",
            "analysis_basis": canonical_digest(sorted(component_ids)),
            "index_encoding": AID_FORMAT,
            "component_ids": sorted(component_ids),
        }
        for language in sorted(languages)
    ]
    return builder.finish(
        capabilities=(capability,), coverage={"exact_keys": namespaces}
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
