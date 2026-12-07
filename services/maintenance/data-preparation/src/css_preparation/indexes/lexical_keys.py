"""Exact lexical keys shared by occurrence and lexical-entry preparation."""

from collections import defaultdict
import re
import unicodedata

LEXICON_KEY_METHOD = "lexical-keys/1"
_STRONG = re.compile(r"[HG]\d{4,5}[A-Za-z]?")


def lemma_key(lemma: str) -> str:
    """Preserve lexical distinctions; unlike word search, do not fold accents."""
    return unicodedata.normalize("NFC", lemma.strip())


def is_strong_key(value: str) -> bool:
    return _STRONG.fullmatch(value) is not None


def lexicon_lemmas(entry):
    """STEP lexicons can explicitly list comma-separated lemma spellings."""
    value = entry.lookup.get("lemma")
    if not isinstance(value, str):
        return set()
    return {
        key
        for item in value.split(",")
        if (key := lemma_key(item)) and not is_strong_key(key)
    }


def lexicon_assignments(sources):
    """Use only a single exact lemma and agreeing attributed Strong identifiers.

    A spelling match is a lookup lead, not proof of a contextual homonym.
    Do not infer a number from the surface form, a multi-lemma article,
    conflicting IDs, or a lexical entry without a supported identifier.
    """
    matches = defaultdict(list)
    for revision, entries in sources:
        for entry in entries:
            lemmas = lexicon_lemmas(entry)
            number = entry.lookup.get("extended_strongs")
            valid = isinstance(number, str) and is_strong_key(number)
            for lemma in lemmas:
                matches[lemma].append(
                    (
                        number if len(lemmas) == 1 and valid else "",
                        revision,
                        entry.entry_id,
                    )
                )
    result = {}
    for lemma, candidates in matches.items():
        numbers = {item[0] for item in candidates}
        if len(numbers) != 1 or "" in numbers:
            continue
        result[lemma] = {
            "kind": "lexicon_lemma_link",
            "lemma": lemma,
            "key": next(iter(numbers)),
            "entries": [
                {"source_revision_id": revision, "entry_id": entry}
                for revision, entry in sorted({item[1:] for item in candidates})
            ],
        }
    return result
