"""Development-time templates for the generated recipe kinds."""

from collections.abc import Mapping, Sequence
from typing import Any

from .adapters.passage_lookup import DECLARATION as LOOKUP, INPUT_FORMAT as LOOKUP_INPUT
from .prepare.evidence import canonical_digest
from .prepare.passage_lookup import PASSAGE_LOOKUP, REGISTRATION_STATEMENTS
from .prepare.reader_references import chapter_anchors, reader_catalogue
from .prepare.records import D1_BATCH_LIMIT

MAX_VERSES = 300
MAX_PREPARE_UNITS = 12  # Keep the quality job below its dependency reference limit.


def native_units(
    book: str, chapters: Mapping[str, str] | Sequence[Sequence[str]]
) -> list[str]:
    """The native verses in the source's own order: a mapping of chapter to verse ranges, or
    pairs of them where a chapter is printed in more than one place."""
    units = []
    pairs = chapters.items() if isinstance(chapters, Mapping) else chapters
    for chapter, labels in pairs:
        for label in labels.split(","):
            bounds = [int(part) for part in label.split("-")]
            if len(bounds) > 2 or not 0 <= bounds[0] <= bounds[-1] or int(chapter) < 1:
                raise ValueError(f"Invalid native range {book}.{chapter}.{label}")
            units.extend(
                f"{book}.{chapter}.{verse}"
                for verse in range(bounds[0], bounds[-1] + 1)
            )
    return units


def _reader_boundaries(
    units: Sequence[str], boundaries: list[int], joins: Sequence[Sequence[str]]
) -> list[int]:
    positions = {unit: position for position, unit in enumerate(units)}
    for group in joins:
        members = [positions[unit] for unit in group]
        first, last = min(members), max(members)
        group_start = first
        chapter = units[first].rsplit(".", 1)[0]
        while first and units[first - 1].rsplit(".", 1)[0] == chapter:
            first -= 1
        after = (
            last + 1
        )  # or the start of the next chapter, if the earlier one overfills
        chapter = units[last].rsplit(".", 1)[0]
        while after < len(units) and units[after].rsplit(".", 1)[0] == chapter:
            after += 1
        for index, boundary in enumerate(boundaries):
            if group_start < boundary <= last:
                following = (
                    boundaries[index + 1] if index + 1 < len(boundaries) else len(units)
                )
                boundaries[index] = first if following - first <= MAX_VERSES else after
    return boundaries


def _partition(units: Sequence[str], joins: Sequence[Sequence[str]]) -> list[list[str]]:
    if not units or len(set(units)) != len(units):
        raise ValueError("A recipe needs a nonempty, distinct native extent")
    if any(len(group) < 2 or len(set(group)) != len(group) for group in joins):
        raise ValueError("A reader join needs distinct native contributors")
    parts = -(-len(units) // MAX_VERSES)
    size = -(-len(units) // parts)
    boundaries = _reader_boundaries(units, list(range(size, len(units), size)), joins)
    ends = [0, *boundaries, len(units)]
    groups = [
        list(units[start:end]) for start, end in zip(ends[:-1], ends[1:], strict=True)
    ]
    if len(groups) > MAX_PREPARE_UNITS or any(
        not 0 < len(group) <= MAX_VERSES for group in groups
    ):
        raise ValueError("Native extent exceeds the prepare partition limits")
    membership = {unit: index for index, group in enumerate(groups) for unit in group}
    if any(len({membership[unit] for unit in join}) != 1 for join in joins):
        raise ValueError("Prepare partition splits a reader reference")
    return groups


def fetch_template(recipe: dict[str, Any]) -> dict[str, Any]:
    extent = recipe["native_extent"]
    return {
        "recipe_version": "preparation-recipe/1",
        **recipe,
        "capabilities": [],
        "units": [
            {
                "unit_id": "acquire",
                "kind": "acquire",
                "native_extent": extent,
                "depends_on": [],
            }
        ],
    }


def _units(
    coordinate: str, groups: list[list[str]], capabilities: list[str]
) -> list[dict[str, Any]]:
    """Prepare units over the groups, in order, then a quality unit over all of them."""
    prepare = [
        {
            "unit_id": f"prepare-{index:02d}",
            "kind": "prepare",
            "native_extent": {"coordinate_version": coordinate, "unit_ids": group},
            "depends_on": [],
        }
        for index, group in enumerate(groups, start=1)
    ]
    return [
        *prepare,
        {
            "unit_id": "quality",
            "kind": "quality",
            "native_extent": {
                "coordinate_version": coordinate,
                "unit_ids": [unit for group in groups for unit in group],
            },
            "depends_on": [unit["unit_id"] for unit in prepare],
            "required_capabilities": capabilities,
        },
    ]


def _book_template(
    recipe: dict[str, Any], units: list[str], joins: Sequence[Sequence[str]]
) -> dict[str, Any]:
    coordinate = recipe["native_extent"]["coordinate_version"]
    groups = _partition(units, joins)
    return {
        "recipe_version": "preparation-recipe/1",
        **recipe,
        "units": _units(coordinate, groups, recipe["capabilities"]),
    }


def text_template(recipe: dict[str, Any], units: list[str]) -> dict[str, Any]:
    return _book_template(recipe, units, ())


def reader_template(
    recipe: dict[str, Any], units: list[str], joins: Sequence[Sequence[str]]
) -> dict[str, Any]:
    return _book_template(
        {**recipe, "capabilities": ["reader_reference"]}, units, joins
    )


def _chapter_groups(
    chapters: Sequence[Sequence[str]], rows: Mapping[str, int]
) -> tuple[list[list[str]], list[int]]:
    """Whole chapters, in order, as few groups as fit one D1 batch with every statement
    counted; returns the groups and each group's row count. `rows` gives a chapter's row
    count where it differs from its number of anchors."""
    room = D1_BATCH_LIMIT - REGISTRATION_STATEMENTS
    groups: list[list[str]] = []
    counts: list[int] = []
    for number, chapter in enumerate(chapters, start=1):
        count = rows.get(str(number), len(chapter))
        if count > room:
            raise ValueError("A reader chapter exceeds one lookup unit")
        if groups and counts[-1] + count <= room:
            groups[-1].extend(chapter)
            counts[-1] += count
        else:
            groups.append(list(chapter))
            counts.append(count)
    return groups, counts


def lookup_template(
    text: dict[str, Any], reader: dict[str, Any], rows: Mapping[str, int]
) -> dict[str, Any]:
    """The passage lookup recipe of one book, from its text and reader recipes.

    It reads what those recipes prepare from the same original; its extent and units are in
    reader coordinates (whole reader chapters), and it keeps the native book code. `rows` is
    the source variables' row count per chapter where it differs from the chapter's anchors;
    each unit declares its row count, and the fill refuses a unit that writes another.
    """
    book = text["native_extent"]["book"]
    if reader["native_extent"] != text["native_extent"]:
        raise ValueError("Text and reader recipes of a lookup cover different books")
    catalogue, entry = reader_catalogue(book)
    scheme = catalogue["reader_scheme_version"]
    recipe_id = f"{text['id']}-lookup"
    groups, counts = _chapter_groups(chapter_anchors(entry), rows)
    units = _units(scheme, groups, [PASSAGE_LOOKUP])
    parameters = {
        "text_recipe": text["revision"],
        "reader_recipe": reader["revision"],
        "unit_rows": {
            unit["unit_id"]: count for unit, count in zip(units, counts, strict=False)
        },
    }
    return {
        "recipe_version": "preparation-recipe/1",
        "id": recipe_id,
        "revision": f"{recipe_id}/{canonical_digest([parameters, units])[:12]}",
        "adapter": {"name": LOOKUP.name, "method_version": LOOKUP.method_version},
        "input_format": LOOKUP_INPUT,
        "parameters": parameters,
        "native_extent": {"book": book, "coordinate_version": scheme},
        "capabilities": [PASSAGE_LOOKUP],
        "dependencies": list(text["dependencies"]),
        "task_inputs": list(text["task_inputs"]),
        "manifest_revision": text["manifest_revision"],
        "units": units,
    }
