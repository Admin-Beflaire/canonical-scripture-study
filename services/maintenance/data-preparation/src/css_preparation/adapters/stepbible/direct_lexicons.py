"""Read the optional exact admitted Greek lexicon inputs of a direct recipe."""

import re

from ...executor.scope_records import original_identity, retained_bytes
from ...indexes.lexical_keys import lexicon_assignments
from ...prepare.records import RecordError
from ..language_aid_entries import step_entries

_COMPONENTS = {"tbesg", "tflsj-0-5624", "tflsj-extra"}
_FIELDS = {
    "source_revision",
    "component",
    "aid_component",
    "commit",
    "locator",
    "sha256",
    "byte_count",
}


def checked_inputs(value):
    if not isinstance(value, list):
        raise RecordError("Lexicon inputs must be explicitly pinned")
    seen = set()
    for item in value:
        if (
            not isinstance(item, dict)
            or set(item) != _FIELDS
            or not all(
                isinstance(item[key], str) and item[key]
                for key in _FIELDS - {"byte_count"}
            )
            or item["aid_component"] not in _COMPONENTS
            or not re.fullmatch(r"[a-f0-9]{40}", item["commit"])
            or not re.fullmatch(r"[a-f0-9]{64}", item["sha256"])
            or not item["locator"].startswith("originals/")
            or type(item["byte_count"]) is not int
            or not 0 < item["byte_count"] <= 64_000_000
        ):
            raise RecordError("Invalid pinned lexicon original")
        identity = (item["source_revision"], item["component"])
        if identity in seen:
            raise RecordError("Duplicate pinned lexicon component")
        seen.add(identity)
    return tuple(value)


def checked_lexicons(storage, inputs):
    return tuple(_checked_original(storage, item) for item in inputs)


def _checked_original(storage, item):
    original = {key: item[key] for key in ("locator", "sha256", "byte_count")}
    rows = storage.select(
        "SELECT id, input_identity FROM eligible_component "
        "WHERE source_revision_id = ? AND component = ?",
        [item["source_revision"], item["component"]],
    )
    if len(rows) != 1 or rows[0]["input_identity"] != original_identity(**original):
        raise RecordError("Lexicon is not the exact admitted retained component")
    return item, original, rows[0]["id"]


def load_assignments(storage, checked):
    sources = []
    for item, original, _ in checked:
        original = retained_bytes(storage, **original)
        sources.append(
            (
                item["source_revision"],
                step_entries(item["aid_component"], original, commit=item["commit"]),
            )
        )
    return lexicon_assignments(sources)
