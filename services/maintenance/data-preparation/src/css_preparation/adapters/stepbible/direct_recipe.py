"""Recipe-selected direct preparation operations on the existing Actions runner.

Recipes can chain independent jobs or use one combined build. Each operation is
bound to a reviewed recipe, admitted original and checked scope; no operation
updates the selected generation.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
import json
from typing import Mapping, Any

from ...executor.scope_candidate import (
    stage_candidate,
    verify_candidate,
    verify_saved_objects,
    verify_saved_records,
)
from ...executor.scope_records import (
    operation_result,
    original_identity,
    read_operations,
    registered_scope,
)
from ...indexes.direct_rows import SOURCE_INDEX_METHOD
from ...prepare.evidence import SourceIdentity, SourceLevel, canonical_digest
from ...prepare.records import RecordError
from ...validate.direct import check_position_pages, check_ranges
from .correction_recipe import correction_payload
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
from .direct_lexicons import (
    bind_inputs,
    checked_inputs,
    checked_lexicons,
    load_assignments,
)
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
        "correct",
        "correct-check",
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
    lexicons: tuple = ()

    @classmethod
    def from_recipe(cls, recipe):
        parameters = dict(recipe["parameters"])
        lexicons = checked_inputs(parameters.pop("lexicon_inputs", []))
        component = Component.from_parameters(parameters)
        revisions = list(dict.fromkeys(item["source_revision"] for item in lexicons))
        extra_refs = [
            {"kind": "source_revision", "id": revision} for revision in revisions
        ]
        book = recipe["native_extent"].get("book")
        if (
            component.source.key not in ("tahot", "tagnt", "lxx")
            or book not in component.source.books
            or recipe["native_extent"]
            != {"book": book, "coordinate_version": component.coordinate_version}
            or (lexicons and component.source.language != "greek")
            or recipe["task_inputs"] != component.task_inputs() + extra_refs
            or recipe["dependencies"] != [component.acquisition_id, *revisions]
        ):
            raise RecordError("Direct book recipe differs from pinned source")
        for unit in recipe["units"]:
            extent = unit["native_extent"]
            operation = extent.get("operation")
            if (
                operation not in OPERATIONS
                or unit["kind"]
                != (
                    "quality"
                    if operation in ("quality", "correct-check")
                    else "prepare"
                )
                or (
                    operation in ("correct", "correct-check")
                    and (
                        type(extent.get("max_records")) is not int
                        or not 1 <= extent["max_records"] <= 1000
                    )
                )
                or extent.get("book") != book
                or extent.get("coordinate_version") != component.coordinate_version
            ):
                raise RecordError("Invalid direct book recipe operation")
        return cls(recipe, component, book, lexicons)

    def _checked_job(self, job):
        self.component.check_inputs(job)
        if job["input_refs"] != self.recipe["task_inputs"] or not any(
            all(unit[key] == job[key] for key in ("unit_id", "kind", "native_extent"))
            for unit in self.recipe["units"]
        ):
            raise RecordError("Job does not match a reviewed direct operation")

    def _scope(self, job, storage):
        component = self.component
        identity = original_identity(
            component.original_key, component.sha256, component.byte_count
        )
        return registered_scope(
            job,
            storage,
            revision=component.revision_id,
            component=component.component,
            extent=self.book,
            coordinate=component.coordinate_version,
            format=METHOD,
            input_identity=identity,
            method=canonical_digest(
                [identity, METHOD, SOURCE_INDEX_METHOD, component.reuse_parameters()]
            ),
            extent_order=component.source.books.index(self.book),
            read_active=job["native_extent"]["operation"]
            in ("correct", "correct-check"),
        )

    def _with_identity(self, storage, source):
        if not self.component.source.retained:
            return self
        rows = storage.select(
            "SELECT s.work_id, s.edition_id, s.representation_id, c.origin, "
            "c.attribution_json, c.terms_basis, c.notices_json "
            "FROM source_component c JOIN source s ON s.id = c.source_id WHERE c.id = ?",
            [source.component_id],
        )
        if len(rows) != 1 or not rows[0]["notices_json"]:
            raise RecordError("Retained LXX has no registered source attribution")
        row = rows[0]
        attribution = row["attribution_json"]
        if not isinstance(attribution, dict) or not attribution:
            raise RecordError("Retained LXX has no registered source attribution")
        display = attribution.get("attribution")
        if not isinstance(display, str) or not display:
            display = json.dumps(attribution, ensure_ascii=False, sort_keys=True)
        details = {
            "registered_attribution": attribution,
            "licence": attribution.get("licence"),
            "terms_basis": row["terms_basis"],
            "notices": row["notices_json"],
        }
        identity = SourceIdentity(
            SourceLevel(row["work_id"], row["work_id"]),
            SourceLevel(row["edition_id"], row["edition_id"]),
            SourceLevel(row["representation_id"], row["representation_id"]),
            SourceLevel(source.revision, source.revision, details),
            display,
            row["origin"],
        )
        return replace(self, component=replace(self.component, known_identity=identity))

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
                self.lexicons,
            ]
        )

    def _lexicon_basis(self, storage):
        checked = checked_lexicons(storage, self.lexicons)
        lemma_basis = None
        if checked:
            lemma_basis = {
                "analysis_basis": canonical_digest(
                    [self.component.analysis_revision_id, self.lexicons]
                ),
                "component_ids": sorted({identity for _, _, identity in checked}),
            }
        return checked, lemma_basis

    def _candidate(self, storage, source, outputs):
        checked, lemma_basis = self._lexicon_basis(storage)
        if outputs is None:
            return tagged_candidate(
                self._original(storage),
                self.component,
                self.book,
                source,
                storage,
                assignments=load_assignments(storage, checked),
                lemma_basis=lemma_basis,
            )
        sharded = restore_shards(_one(outputs, "shard"), storage)
        analyses = combine_analyses(
            sharded, outputs.get("reference", []), outputs.get("index", [])
        )
        book = index_book(sharded, self.component, indexes=analyses)
        return candidate_from_book(
            book, self.component, source, storage, lemma_basis=lemma_basis
        )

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
        if operation in ("correct", "correct-check"):
            checked, lemma_basis = self._lexicon_basis(storage)
            return correction_payload(
                self, job, storage, source, outputs, checked, lemma_basis, recheck
            )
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
        families = extent.get("families", INDEX_FAMILIES)
        assignments = (
            load_assignments(storage, checked_lexicons(storage, self.lexicons))
            if "lemma" in families
            else None
        )
        return index_payload(
            sharded, self.component, extent, families, assignments=assignments
        )

    def run_scope(self, job, storage, run_id, recheck):
        self._checked_job(job)
        source = self._scope(job, storage)
        bound = replace(
            self,
            lexicons=bind_inputs(
                self.lexicons, job["constraints"].get("lexicon_originals", {})
            ),
        )._with_identity(storage, source)
        # Bind the actual registered retained pins before reusing checkpoints.
        checked_lexicons(storage, bound.lexicons)
        basis = bound._basis(source)
        operation = job["native_extent"]["operation"]
        outputs = (
            {}
            if operation in ("build", "quality", "check")
            else read_operations(storage, job, basis)
        )
        payload = bound._run(job, storage, source, outputs, recheck)
        return operation_result(
            storage, job, run_id, recheck, basis, operation, payload
        )
