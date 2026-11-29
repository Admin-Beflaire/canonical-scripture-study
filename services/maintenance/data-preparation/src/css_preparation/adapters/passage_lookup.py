"""Passage lookup adapter: fills the prepared passage lookup of one book (P13).

It is the same for every source. A lookup recipe names the book's text recipe and reader
recipe; their own adapters rebuild what they prepare from the pinned original, in memory, and
the lookup rows are derived from that. No source format is read here.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable, Mapping

from ..prepare.passage_lookup import METHOD_VERSION, PASSAGE_LOOKUP, build_lookup_output
from ..prepare.records import RecordError, RecordSet
from . import AdapterDeclaration, AdapterRegistry

INPUT_FORMAT = "prepared/bible-text-and-reader"
DECLARATION = AdapterDeclaration(
    "passage-lookup",
    METHOD_VERSION,
    frozenset({INPUT_FORMAT}),
    frozenset({PASSAGE_LOOKUP}),
    frozenset({"text_recipe", "reader_recipe", "unit_rows"}),
    (
        "Rows exist only for reader anchors with a checked mapping",
        "Literary-unit pointers stay empty until unit outputs exist",
    ),
)
# What a book recipe rebuilds in memory: its evidence outputs, from the stored original.
Rebuild = Callable[[Any], RecordSet]


@dataclass(frozen=True)
class LookupRecipe:
    recipe: Mapping[str, Any]
    text: Rebuild
    reader: Rebuild

    @classmethod
    def from_recipe(
        cls, recipe: Mapping[str, Any], text: Rebuild | None, reader: Rebuild | None
    ) -> "LookupRecipe":
        registry = AdapterRegistry()
        registry.register(DECLARATION)
        registry.resolve(dict(recipe))
        if text is None or reader is None:
            raise RecordError(
                f"Recipe {recipe['id']} names a text or reader recipe that cannot rebuild"
            )
        if set(recipe["native_extent"]) != {"book", "coordinate_version"}:
            raise RecordError(f"Recipe {recipe['id']} must name one native book")
        return cls(recipe, text, reader)

    def _check_job(self, job: Mapping[str, Any]) -> None:
        """The job is a reviewed unit of this recipe and names the recipe's inputs."""
        refs = {(ref["kind"], ref["id"]) for ref in job["input_refs"]}
        wanted = {(ref["kind"], ref["id"]) for ref in self.recipe["task_inputs"]}
        if not wanted <= refs:
            raise RecordError("The task does not name this recipe's inputs")
        if not any(
            unit["unit_id"] == job["unit_id"]
            and unit["kind"] == job["kind"]
            and unit["native_extent"] == job["native_extent"]
            for unit in self.recipe["units"]
        ):
            raise RecordError("Lookup job does not match a reviewed recipe unit")

    def _unit(self, text: RecordSet, reader: RecordSet, unit: Mapping) -> RecordSet:
        """One unit's lookup output, refused unless it writes the rows its recipe declares,
        so the unit boundaries are known to fit one D1 batch."""
        book = self.recipe["native_extent"]["book"]
        records = build_lookup_output(
            text, reader, unit["native_extent"]["unit_ids"], book
        )
        written = len(records.rows(PASSAGE_LOOKUP))
        declared = self.recipe["parameters"]["unit_rows"].get(unit["unit_id"])
        if written != declared:
            raise RecordError(
                f"Lookup unit {unit['unit_id']} writes {written} rows; its recipe declares "
                f"{declared}. Correct the row counts in the source variables"
            )
        return records

    def prepare(self, job: Mapping[str, Any], storage: Any) -> RecordSet:
        self._check_job(job)
        return self._unit(self.text(storage), self.reader(storage), job)

    def read_expected(self, job: Mapping[str, Any], storage: Any) -> RecordSet:
        """For the quality check: every lookup output of the reviewed partition, and the
        text and reader outputs its rows rely on, rebuilt from the original."""
        self._check_job(job)
        text, reader = self.text(storage), self.reader(storage)
        records = RecordSet().merge(text).merge(reader)
        for unit in self.recipe["units"]:
            if unit["kind"] == "prepare":
                records.merge(self._unit(text, reader, unit))
        return records
