"""Bind a reviewed edition artefact to finite Preparation jobs."""

from dataclasses import dataclass
import hashlib
import re
from typing import Any, Mapping

from ...prepare.evidence import NativeText
from ...prepare.reader_references import READER_REFERENCE
from ...prepare.records import D1_BATCH_LIMIT, RecordError, RecordSet
from .. import AdapterDeclaration, AdapterRegistry
from ..retained import retained_identity, retained_original
from .book import COORDINATES, FORMAT, Book, read_book
from .prepare import CAPABILITIES, METHOD, prepare_text
from .reader import prepare_reader

DECLARATION = AdapterDeclaration(
    "lxx-editions",
    METHOD,
    frozenset({FORMAT}),
    CAPABILITIES | {READER_REFERENCE},
    frozenset({"artifact_sha256", "base_stream", "native_scheme"}),
)


@dataclass(frozen=True)
class EditionRecipe:
    recipe: Mapping[str, Any]

    @classmethod
    def from_recipe(cls, recipe: Mapping[str, Any]) -> "EditionRecipe":
        registry = AdapterRegistry()
        registry.register(DECLARATION)
        registry.resolve(dict(recipe))
        bound = cls(recipe)
        bound._check()
        return bound

    @property
    def revision(self) -> str:
        (revision,) = [
            row["id"]
            for row in self.recipe["task_inputs"]
            if row["kind"] == "source_revision"
        ]
        return revision

    @property
    def reader(self) -> bool:
        return READER_REFERENCE in self.recipe["capabilities"]

    @property
    def groups(self) -> list[list[str]]:
        return [
            unit["native_extent"]["unit_ids"]
            for unit in self.recipe["units"]
            if unit["kind"] == "prepare"
        ]

    def _check(self) -> None:
        parameters = self.recipe["parameters"]
        units = self.recipe["units"]
        extent = self.recipe["native_extent"]
        capabilities = set(self.recipe["capabilities"])
        if (
            extent["coordinate_version"] != COORDINATES
            or not re.fullmatch(r"[0-9a-f]{64}", parameters["artifact_sha256"])
            or not parameters["base_stream"]
            or not parameters["native_scheme"]
            or not self.groups
            or units[-1]["kind"] != "quality"
            or [ref for group in self.groups for ref in group]
            != units[-1]["native_extent"]["unit_ids"]
            or not {"source_context", "word_exact"}.issubset(capabilities)
        ):
            raise RecordError(
                "Edition recipe differs from its reviewed source or extent"
            )
        if not self.revision:
            raise RecordError("Edition recipe needs one acquired source")

    def _book(self, storage: Any) -> Book:
        original = retained_original(storage, self.revision)
        parameters = self.recipe["parameters"]
        if hashlib.sha256(original).hexdigest() != parameters["artifact_sha256"]:
            raise RecordError("Edition artifact differs from the reviewed digest")
        book = read_book(
            original, self.recipe["native_extent"]["book"], parameters["base_stream"]
        )
        if [ref for group in self.groups for ref in group] != [
            unit for unit, _ in book.text.units
        ]:
            raise RecordError("Edition recipe partition differs from the reviewed book")
        return book

    def _scope(self, job: Mapping[str, Any]) -> list[str]:
        declared = {(row["kind"], row["id"]) for row in self.recipe["task_inputs"]}
        actual = {(row["kind"], row["id"]) for row in job["input_refs"]}
        if declared.issubset(actual):
            for unit in self.recipe["units"]:
                if all(
                    unit[key] == job[key]
                    for key in ("kind", "unit_id", "native_extent")
                ):
                    return unit["native_extent"]["unit_ids"]
        raise RecordError("Edition job does not match a reviewed recipe unit")

    def _reader(self, book: Book, text: NativeText, storage: Any) -> RecordSet:
        parameters = self.recipe["parameters"]
        return prepare_reader(
            retained_identity(storage, self.revision),
            book,
            text,
            parameters["artifact_sha256"],
            parameters["native_scheme"],
        )

    def prepare(self, job: Mapping[str, Any], storage: Any) -> RecordSet:
        units = self._scope(job)
        book = self._book(storage)
        text = book.select(units)
        identity = retained_identity(storage, self.revision)
        records = prepare_text(
            identity, book, text, self.recipe["parameters"]["artifact_sha256"]
        )
        if self.reader:
            records.merge(self._reader(book, text, storage))
        if len(records.statements()) > D1_BATCH_LIMIT:
            raise RecordError("Edition preparation unit exceeds one D1 batch")
        return records

    def read_source(self, revision: str, storage: Any) -> NativeText:
        if revision != self.revision:
            raise RecordError("Quality asked for another edition revision")
        return self._book(storage).text

    def read_reader_references(self, job: Mapping[str, Any], storage: Any) -> RecordSet:
        self._scope(job)
        book = self._book(storage)
        result = RecordSet()
        for units in self.groups:
            result.merge(self._reader(book, book.select(units), storage))
        return result
