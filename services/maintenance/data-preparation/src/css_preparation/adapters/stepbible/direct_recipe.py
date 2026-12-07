"""Recipe-selected direct preparation operations on the existing Actions runner.

Recipes can chain independent jobs or use one combined build. Each operation is
bound to a reviewed recipe, admitted original and checked scope; no operation
updates the selected generation.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Mapping, Any

from ...contracts import unit_result
from ...executor.scope_candidate import (
    stage_candidate,
    verify_candidate,
    verify_saved_objects,
    verify_saved_records,
)
from ...executor.scope_records import original_identity, read_operations, save_operation
from ...prepare.direct import ScopeInput
from ...prepare.evidence import canonical_digest
from ...prepare.records import RecordError
from ...validate.direct import check_position_pages, check_ranges
from .direct_candidate import candidate_from_book, tagged_candidate
from .direct_checkpoints import (
    clean_payload,
    combine_analyses,
    index_payload,
    reference_payload,
    restore_clean,
    restore_shards,
    save_shards,
)
from .direct_format import inspect_component
from .direct_keys import INDEX_FAMILIES
from .direct_shards import METHOD, clean_book, index_book, prepare_shards, split_shards
from .source import Component

OPERATIONS = frozenset(
    (
        "analyze",
        "clean",
        "shard",
        "reference",
        "index",
        "stage",
        "build",
        "check",
        "quality",
    )
)


def _one(outputs, name):
    values = outputs.get(name, [])
    if len(values) != 1:
        raise RecordError("Operation needs exactly one checked dependency")
    return values[0]


@dataclass(frozen=True)
class DirectBookRecipe:
    recipe: Mapping[str, Any]
    component: Component
    book: str

    @classmethod
    def from_recipe(cls, recipe):
        component = Component.from_parameters(recipe["parameters"])
        book = recipe["native_extent"].get("book")
        if (
            component.source.key not in ("tahot", "tagnt")
            or book not in component.source.books
            or recipe["native_extent"]
            != {"book": book, "coordinate_version": component.coordinate_version}
            or recipe["task_inputs"] != component.task_inputs()
            or recipe["dependencies"] != [component.acquisition_id]
        ):
            raise RecordError("Direct book recipe differs from pinned source")
        for unit in recipe["units"]:
            extent = unit["native_extent"]
            operation = extent.get("operation")
            if (
                operation not in OPERATIONS
                or unit["kind"] != ("quality" if operation == "quality" else "prepare")
                or extent.get("book") != book
                or extent.get("coordinate_version") != component.coordinate_version
            ):
                raise RecordError("Invalid direct book recipe operation")
        return cls(recipe, component, book)

    def _checked_job(self, job):
        self.component.check_inputs(job)
        if not any(
            all(unit[key] == job[key] for key in ("unit_id", "kind", "native_extent"))
            for unit in self.recipe["units"]
        ):
            raise RecordError("Job does not match a reviewed direct operation")

    def _scope(self, job, storage):
        component = self.component
        constraints = job["constraints"]
        generation = constraints.get("generation")
        if type(generation) is not int or generation < 1:
            raise RecordError("Control must name the exact candidate generation")
        rows = storage.select(
            "SELECT c.id, c.input_identity, s.active_generation, g.basis_digest "
            "FROM scope s JOIN eligible_component c ON c.source_id = s.source_id "
            "LEFT JOIN scope_generation g ON g.scope_id = s.id AND g.generation = s.active_generation "
            "WHERE s.id = ? AND s.native_scope = ? AND s.withdrawn = 0 "
            "AND c.source_revision_id = ? AND c.component = ?",
            [
                constraints["scope_id"],
                self.book,
                component.revision_id,
                component.component,
            ],
        )
        expected = constraints["expected_scope_basis"]
        identity = original_identity(
            component.original_key, component.sha256, component.byte_count
        )
        if (
            len(rows) != 1
            or rows[0]["input_identity"] != identity
            or rows[0]["basis_digest"] != expected
            or rows[0]["active_generation"] == generation
        ):
            raise RecordError("Scope, admission or exact retained input basis differs")
        method = canonical_digest([identity, METHOD, component.reuse_parameters()])
        return ScopeInput(
            constraints["scope_id"],
            generation,
            rows[0]["id"],
            component.revision_id,
            component.coordinate_version,
            METHOD,
            method,
            expected,
            component.source.books.index(self.book),
        )

    def _original(self, storage):
        return self.component.check_original(
            storage.read_blob(self.component.original_key)
        )

    def _basis(self, source):
        # Local analyses can be reused across tasks/generations, but never for
        # another scope, component, original or processing method.
        return canonical_digest(
            [
                source.scope_id,
                source.component_id,
                source.revision,
                source.coordinate,
                source.format,
                source.input_method_digest,
                self.book,
            ]
        )

    def _candidate(self, storage, source, outputs):
        if outputs is None:
            return tagged_candidate(
                self._original(storage), self.component, self.book, source, storage
            )
        sharded = restore_shards(_one(outputs, "shard"), storage)
        analyses = combine_analyses(
            sharded, outputs.get("reference", []), outputs.get("index", [])
        )
        book = index_book(sharded, self.component, indexes=analyses)
        return candidate_from_book(book, self.component, source, storage)

    def _build(self, operation, storage, source, outputs, recheck):
        candidate = self._candidate(
            storage, source, outputs if operation == "stage" else None
        )
        digest = stage_candidate(candidate, storage, recheck)
        return {
            "candidate_basis": digest,
            "generation": source.generation,
            "coverage": candidate.generation["coverage_json"],
        }

    def _quality(self, job, storage, source, operation):
        expected = self._candidate(storage, source, None)
        if job["constraints"].get("candidate_basis") != expected.basis:
            raise RecordError("Quality expected a different candidate digest")
        checks = {
            "records": lambda: verify_saved_records(expected, storage),
            "objects": lambda: verify_saved_objects(expected, storage),
            "ranges": lambda: check_ranges(expected),
            "positions": lambda: check_position_pages(expected),
        }
        selected = (
            tuple(checks)
            if operation == "quality"
            else tuple(job["native_extent"].get("checks", ()))
        )
        if not selected or not set(selected) <= checks.keys():
            raise RecordError("Unknown or empty quality check selection")
        if operation == "quality":
            verify_candidate(expected, storage)
        else:
            for name in selected:
                checks[name]()
        return {
            "candidate_basis": expected.basis,
            "generation": source.generation,
            "checked": list(selected),
            "coverage": expected.generation["coverage_json"],
            "coverage_state": expected.generation["coverage_state"],
        }

    def _source_operation(self, operation, storage, source, outputs, recheck):
        if operation == "shard":
            if outputs.get("clean"):
                sharded = split_shards(
                    restore_clean(_one(outputs, "clean")), self.component
                )
            else:
                sharded = prepare_shards(
                    self._original(storage), self.component, self.book
                )
            return save_shards(sharded, source, storage, recheck)
        analyzed = inspect_component(self._original(storage), self.component)
        if operation == "analyze":
            return {"audit": analyzed.audit}
        return clean_payload(clean_book(analyzed, self.component, self.book))

    def _run(self, job, storage, source, outputs, recheck):
        extent = job["native_extent"]
        operation = extent["operation"]
        if operation in ("analyze", "clean", "shard"):
            return self._source_operation(operation, storage, source, outputs, recheck)
        if operation in ("stage", "build"):
            return self._build(operation, storage, source, outputs, recheck)
        if operation in ("check", "quality"):
            return self._quality(job, storage, source, operation)
        sharded = restore_shards(
            _one(outputs, "shard"), storage, extent.get("chapters")
        )
        if operation == "reference":
            return reference_payload(sharded, self.component, extent)
        return index_payload(
            sharded, self.component, extent, extent.get("families", INDEX_FAMILIES)
        )

    def run_scope(self, job, storage, run_id, recheck):
        self._checked_job(job)
        source = self._scope(job, storage)
        basis = self._basis(source)
        operation = job["native_extent"]["operation"]
        outputs = (
            {}
            if operation in ("build", "quality", "check")
            else read_operations(storage, job, basis)
        )
        payload = self._run(job, storage, source, outputs, recheck)
        recheck()
        ref = save_operation(storage, job, basis, operation, payload, run_id)
        return unit_result(
            job,
            run_id,
            "succeeded",
            completed_extent=job["native_extent"],
            remaining_extent={},
            output_refs=[ref],
            checkpoint_ref=ref,
            quality_receipt_ref=ref if operation == "quality" else None,
        )
