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
    frozenset({"text_recipe", "reader_recipe"}),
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

    def _units(self, storage: Any, groups: list[list[str]]) -> RecordSet:
        text, reader = self.text(storage), self.reader(storage)
        book = self.recipe["native_extent"]["book"]
        records = RecordSet()
        for anchors in groups:
            records.merge(build_lookup_output(text, reader, anchors, book))
        return records

    def prepare(self, job: Mapping[str, Any], storage: Any) -> RecordSet:
        self._check_job(job)
        return self._units(storage, [job["native_extent"]["unit_ids"]])

    def read_expected(self, job: Mapping[str, Any], storage: Any) -> RecordSet:
        """Rebuild every lookup output of the reviewed partition, for the quality check."""
        self._check_job(job)
        groups = [
            unit["native_extent"]["unit_ids"]
            for unit in self.recipe["units"]
            if unit["kind"] == "prepare"
        ]
        return self._units(storage, groups)
