"""Bind reviewed lexicon revisions to exact admitted retained originals."""

import re

from ...executor.scope_records import checked_retained_original, retained_bytes
from ...indexes.lexical_keys import lexicon_assignments
from ...prepare.records import RecordError
from ..language_aid_entries import step_entries

_COMPONENTS = {"tbesg", "tflsj-0-5624", "tflsj-extra"}
_FIELDS = {"source_revision", "component", "commit"}


def checked_inputs(value):
    if not isinstance(value, list):
        raise RecordError("Lexicon revisions must be explicitly declared")
    seen = set()
    for item in value:
        if (
            not isinstance(item, dict)
            or set(item) != _FIELDS
            or not all(isinstance(item[key], str) and item[key] for key in _FIELDS)
            or item["component"] not in _COMPONENTS
            or not re.fullmatch(r"[a-f0-9]{40}", item["commit"])
            or item["source_revision"] in seen
        ):
            raise RecordError("Invalid or repeated reviewed lexicon revision")
        seen.add(item["source_revision"])
    return tuple(value)


def bind_inputs(inputs, pins):
    """Control supplies the recorded SHA-256, not an invented recipe constant."""
    if not isinstance(pins, dict) or set(pins) != {
        item["source_revision"] for item in inputs
    }:
        raise RecordError("Control must bind the declared lexicon originals")
    return tuple((item, pins[item["source_revision"]]) for item in inputs)


def checked_lexicons(storage, inputs):
    return tuple(
        (
            item,
            original,
            checked_retained_original(
                storage, item["source_revision"], item["component"], original
            ),
        )
        for item, original in inputs
    )


def load_assignments(storage, checked):
    sources = []
    for item, original, _ in checked:
        data = retained_bytes(storage, **original)
        sources.append(
            (
                item["source_revision"],
                step_entries(item["component"], data, commit=item["commit"]),
            )
        )
    return lexicon_assignments(sources)
