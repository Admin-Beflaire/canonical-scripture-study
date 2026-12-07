"""Independent checks for direct candidate ranges and exact position pages."""

from __future__ import annotations

from collections import defaultdict
import hashlib

from css_shared.direct_positions import decode_positions

from ..prepare.records import RecordError


def check_range(row: dict, data: bytes) -> None:
    start, length = row.get("byte_start"), row.get("byte_length")
    if (
        type(start) is not int
        or type(length) is not int
        or start < 0
        or length <= 0
        or start + length > len(data)
    ):
        raise RecordError("Candidate range falls outside its object")
    value = data[start : start + length]
    if hashlib.sha256(value).hexdigest() != row["sha256"]:
        raise RecordError("Candidate range digest differs")
    try:
        value.decode("utf-8")
    except UnicodeError as error:
        raise RecordError("Candidate range splits a UTF-8 scalar") from error


def check_ranges(candidate, load_external=None) -> None:
    """Check all actual object/range attachments; never infer empty evidence."""
    objects = dict(candidate.blobs)
    for table in (
        "passage",
        "literary_unit",
        "exact_key",
        "scope_statement",
        "unit_text_range",
    ):
        for row in candidate.rows(table):
            identity = row.get("object_id")
            if identity is None:
                continue
            if identity not in objects:
                if table != "unit_text_range" or load_external is None:
                    raise RecordError("Candidate range has no verified object")
                objects[identity] = load_external(identity)
            check_range(row, objects[identity])


def _namespace(row):
    return tuple(
        row[key]
        for key in (
            "family",
            "language",
            "method_version",
            "qualifier_kind",
            "qualifier_id",
        )
    )


def check_position_pages(candidate) -> None:
    """Validate namespace membership, counts, canonical order and page continuity."""
    declarations = candidate.generation["coverage_json"].get("exact_keys", [])
    namespaces = {_namespace(row): row for row in declarations}
    if len(namespaces) != len(declarations):
        raise RecordError("Duplicate candidate exact-key namespace")
    groups = defaultdict(list)
    for row in candidate.rows("exact_key"):
        namespace = namespaces.get(_namespace(row))
        if namespace is None or row["component_id"] not in namespace["component_ids"]:
            raise RecordError("Candidate key has no checked component namespace")
        if row["kind"] == "positions":
            groups[(_namespace(row), row["key"])].append(row)
    for rows in groups.values():
        _check_pages(rows)


def _check_pages(rows):
    previous = None
    for ordinal, row in enumerate(sorted(rows, key=lambda value: value["ordinal"])):
        if row["ordinal"] != ordinal:
            raise RecordError("Missing or repeated candidate position page")
        try:
            positions = decode_positions(row["positions"], row["hit_count"])
        except (ValueError, TypeError) as error:
            raise RecordError(
                "Invalid candidate exact position count or encoding"
            ) from error
        if previous is not None and previous >= positions[0]:
            raise RecordError("Candidate key pages are not strictly ordered")
        previous = positions[-1]
