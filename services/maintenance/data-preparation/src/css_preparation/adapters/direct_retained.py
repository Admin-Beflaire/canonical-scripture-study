"""Target recipes for retained source inputs, with independent build and quality.

The checked dispatch names the reviewed recipe; the registered component
binds the retained original's digest and size. No source admission, acquisition
or selection is performed here.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
import json
import re

from ..executor.scope_candidate import stage_candidate, verify_candidate
from ..executor.scope_records import (
    checked_retained_original,
    operation_result,
    original_identity,
    read_operations,
    registered_scope,
    retained_bytes,
)
from ..prepare.direct_entries import (
    AID_FORMAT,
    aid_candidate,
    merge_aid_rows,
    package_candidate,
    statement_candidate,
)
from ..prepare.direct_literary import literary_candidate
from ..prepare.direct_source_entries import source_entry_candidate
from ..prepare.evidence import canonical_digest
from ..contracts import CANDIDATE_CONTRACT_VERSION
from .character_statement import parse_statement
from ..prepare.records import RecordError
from .language_aid_entries import AidEntry, bdb_entries, bdb_index_entries, step_entries
from .lxx_editions.direct import METHOD as AMALGAM, edition_candidate


METHOD = "direct-retained/2"
_KINDS = {
    "aid",
    "statement",
    "package",
    "amalgam",
    "literary",
    "commentary",
    "background",
}


def _aid_inputs(params, pins, storage):
    declared = params["sources"]
    if not isinstance(pins, dict) or set(pins) != {
        item["source_revision"] for item in declared
    }:
        raise RecordError("Control must bind every admitted aid original")
    result = []
    for item in declared:
        pin = pins[item["source_revision"]]
        identity = checked_retained_original(
            storage, item["source_revision"], item["component"], pin
        )
        result.append((item, pin, identity))
    return result


def _aid_source(item, pin, identity, storage):
    data = retained_bytes(storage, **pin)
    readers = {"bdb": bdb_entries, "bdb-index": bdb_index_entries}
    reader = readers.get(item["component"])
    entries = (
        reader(data, commit=item["commit"])
        if reader
        else step_entries(item["component"], data, commit=item["commit"])
    )
    return {
        "source": item,
        "input_identity": original_identity(**pin),
        "component_id": identity,
        "entries": [asdict(entry) for entry in entries],
    }


def _aid(originals, params, source, storage, outputs=None):
    if outputs is None:
        outputs = [_aid_source(*value, storage) for value in originals]
    by_revision = {row["source"]["source_revision"]: row for row in outputs}
    if len(by_revision) != len(outputs) or len(outputs) != len(originals):
        raise RecordError("Incomplete or duplicate aid source preparation")
    inputs = []
    for item, pin, identity in originals:
        row = by_revision.get(item["source_revision"])
        if (
            row is None
            or row["source"] != item
            or row["component_id"] != identity
            or row["input_identity"] != original_identity(**pin)
        ):
            raise RecordError("Prepared aid source differs from the checked input")
        inputs.append(
            (
                identity,
                item["source_revision"],
                item["language"],
                [AidEntry(**entry) for entry in row["entries"]],
            )
        )
    capability = params["capability"]
    rows = merge_aid_rows((), inputs, capability)
    return aid_candidate(
        source, rows, capability, [item[2] for item in originals], storage
    )


def _check_aid_params(params, recipe):
    sources = params.get("sources")
    if not isinstance(sources, list) or not sources:
        raise RecordError("Amalgam recipe must declare its admitted components")
    capability = params.get("capability")
    allowed = {
        "lexicon_entry": {
            "tbesh": "hebrew",
            "tbesg": "greek",
            "tflsj-0-5624": "greek",
            "tflsj-extra": "greek",
            "bdb": "hebrew",
            "bdb-index": "hebrew",
        },
        "proper_name": {"tipnr": "hebrew"},
        "grammar_expansion": {"tehmc": "hebrew", "tegmc": "greek"},
    }
    if capability not in allowed:
        raise RecordError("Invalid amalgamated aid capability")
    revisions = []
    for item in sources:
        if (
            set(item) != {"source_revision", "component", "commit", "language"}
            or allowed[capability].get(item["component"]) != item["language"]
            or not re.fullmatch(r"[a-f0-9]{40}", item["commit"])
            or not isinstance(item["source_revision"], str)
            or not item["source_revision"]
        ):
            raise RecordError("Invalid reviewed aid source")
        revisions.append(item["source_revision"])
    if (
        len(set(revisions)) != len(revisions)
        or recipe["task_inputs"]
        != [{"kind": "source_revision", "id": revision} for revision in revisions]
        or recipe["dependencies"] != revisions
    ):
        raise RecordError("Amalgam source revisions differ from recipe inputs")


def _package(original, source, storage):
    def resolve(entry):
        rows = storage.select(
            "SELECT dependency_id FROM active_dependency WHERE scope_id = ? AND dependency_id = ? LIMIT 1",
            [entry["target_scope_id"], entry["target_dependency_id"]],
        )
        return rows == [{"dependency_id": entry["target_dependency_id"]}]

    return package_candidate(source, json.loads(original), resolve, storage)


@dataclass(frozen=True)
class RetainedScopeRecipe:
    recipe: dict

    @classmethod
    def from_recipe(cls, recipe):
        params = recipe["parameters"]
        kind = params.get("kind")
        revision = params.get("source_revision")
        if kind == "aid":
            _check_aid_params(params, recipe)
        elif (
            kind not in _KINDS
            or not isinstance(revision, str)
            or not revision
            or not params.get("component")
            or recipe["task_inputs"] != [{"kind": "source_revision", "id": revision}]
            or recipe["dependencies"] != [revision]
            or not recipe["native_extent"].get("coordinate_version")
        ):
            raise RecordError("Retained recipe has no exact reviewed source scope")
        for unit in recipe["units"]:
            extent = dict(unit["native_extent"])
            revision = extent.pop("source_revision", None)
            if (
                unit["kind"] not in ("prepare", "quality")
                or extent != recipe["native_extent"]
                or (
                    revision is not None
                    and (
                        kind != "aid"
                        or unit["kind"] != "prepare"
                        or revision not in recipe["dependencies"]
                    )
                )
            ):
                raise RecordError(
                    "Retained recipe does not declare a matching operation extent"
                )
        return cls(recipe)

    def _input(self, job, storage):
        params = self.recipe["parameters"]
        extent = self.recipe["native_extent"]
        if params["kind"] == "aid":
            originals = _aid_inputs(
                params, job["constraints"].get("originals"), storage
            )
            anchor, pin, _ = originals[0]
            # Stable shard method: source additions do not change unrelated
            # object identities. The receipt separately binds exact inputs.
            source = registered_scope(
                job,
                storage,
                revision=anchor["source_revision"],
                component=anchor["component"],
                extent=extent["component"],
                coordinate=extent["coordinate_version"],
                format=AID_FORMAT,
                input_identity=original_identity(**pin),
                method=canonical_digest([AID_FORMAT, params["capability"]]),
            )
            return source, originals
        original = job["constraints"].get("original")
        if not isinstance(original, dict) or set(original) != {
            "locator",
            "sha256",
            "byte_count",
        }:
            raise RecordError("Control must identify the registered retained original")
        identity = original_identity(**original)
        source = registered_scope(
            job,
            storage,
            revision=params["source_revision"],
            component=params["component"],
            extent=extent["component"],
            coordinate=extent["coordinate_version"],
            format=AMALGAM
            if params["kind"] == "amalgam"
            else "plain-text/1"
            if params["kind"] in ("commentary", "background")
            else METHOD,
            input_identity=identity,
            method=canonical_digest([identity, METHOD, params]),
        )
        return source, retained_bytes(storage, **original)

    def _build(self, source, original, storage, outputs=None):
        params = self.recipe["parameters"]
        kind = params["kind"]
        if kind == "aid":
            return _aid(original, params, source, storage, outputs)
        if kind == "amalgam":
            return edition_candidate(
                source, original, params["book"], params["base_stream"], storage
            )
        if kind == "literary":
            return literary_candidate(source, json.loads(original), storage)
        if kind == "statement":
            return statement_candidate(source, original, storage)
        if kind in ("commentary", "background"):
            entries = json.loads(original)
            if not isinstance(entries, list) or not all(
                isinstance(entry, list)
                and len(entry) == 2
                and all(isinstance(v, str) for v in entry)
                for entry in entries
            ):
                raise RecordError(
                    "Source entries must retain their native IDs and text"
                )
            return source_entry_candidate(
                source, entries, kind, params["language"], storage
            )
        return _package(original, source, storage)

    def run_scope(self, job, storage, run_id, recheck):
        if (
            not any(
                all(
                    unit[key] == job[key]
                    for key in ("unit_id", "kind", "native_extent")
                )
                for unit in self.recipe["units"]
            )
            or job["input_refs"] != self.recipe["task_inputs"]
        ):
            raise RecordError("Job does not match the retained source recipe")
        source, original = self._input(job, storage)
        if (
            self.recipe["parameters"]["kind"] == "statement"
            and job["contract_version"] == CANDIDATE_CONTRACT_VERSION
        ):
            statement = parse_statement(original)
            decisions = [
                item
                for item in job["constraints"].get("decision_refs", [])
                if item.get("kind") == "statement"
            ]
            if (
                len(decisions) != 1
                or any(
                    decisions[0].get(key) != statement[key]
                    for key in ("name", "version")
                )
                or not decisions[0].get("ref")
            ):
                raise RecordError("Statement does not match the owner's exact approval")
        basis = source.input_method_digest
        outputs = None
        quality = job["kind"] == "quality"
        if self.recipe["parameters"]["kind"] == "aid":
            revision = job["native_extent"].get("source_revision")
            if revision is not None:
                item = next(
                    value
                    for value in original
                    if value[0]["source_revision"] == revision
                )
                return operation_result(
                    storage,
                    job,
                    run_id,
                    recheck,
                    basis,
                    "aid-source",
                    _aid_source(*item, storage),
                )
            if not quality:
                outputs = read_operations(storage, job, basis).get("aid-source", [])
            basis = canonical_digest([basis, original])
        candidate = self._build(source, original, storage, outputs)
        if quality:
            stages = read_operations(storage, job, basis).get("stage", [])
            if (
                len(stages) != 1
                or stages[0]["candidate_basis"] != candidate.basis
                or stages[0]["generation"] != source.generation
                or job["constraints"].get("candidate_basis") != candidate.basis
            ):
                raise RecordError("Quality expected a different checked candidate")
            verify_candidate(candidate, storage)
        else:
            stage_candidate(candidate, storage, recheck)
        return operation_result(
            storage,
            job,
            run_id,
            recheck,
            basis,
            "quality" if quality else "stage",
            {
                "candidate_basis": candidate.basis,
                "generation": source.generation,
                "coverage": candidate.generation["coverage_json"],
            },
        )
