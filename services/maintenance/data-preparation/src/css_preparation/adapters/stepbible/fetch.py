"""Fetch one pinned STEPBible-Data file: keep the original and register its source and admission.

A fetch recipe covers one component file. A book recipe (`__init__.py`) builds from the saved
original, so one fetch serves every book in the file and either can run on its own.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Mapping

from ...acquire.fetch import fetch_original
from ...acquire import direct
from ...acquire.retention import (
    AdmissionBasis,
    InputRecord,
    assert_usable,
    declared_admission,
)
from ...acquire.transfer import Route
from ...prepare.records import RecordError, RecordSet, comparable
from .. import AdapterDeclaration, AdapterRegistry
from . import INPUT_FORMAT
from .source import RAW_HOST, Component

DECLARATION = AdapterDeclaration(
    "stepbible-fetch",
    "stepbible-fetch/1",
    frozenset({INPUT_FORMAT}),
    frozenset(),
    frozenset(
        {
            "source",
            "commit",
            "component",
            "path",
            "sha256",
            "byte_count",
            "admission_record",
            "source_profile",
        }
    ),
)


def _stated_admission(
    recipe: Mapping[str, Any], component: Component
) -> dict[str, Any]:
    """The recipe's admission record for this file: it names the fixed commit and path, which
    is the route Control compares, and credits the source as its identity does."""
    row = declared_admission(
        recipe["parameters"].get("admission_record"),
        component.revision_id,
        component.component,
    )
    assert_usable(
        InputRecord(
            component.revision_id,
            component.component,
            component.acquisition_id,
            f"git-commit:{component.commit}",
            component.byte_count,
            component.sha256,
            True,
            AdmissionBasis(
                ("Maintenance Control task admission decision",),
                row["terms_basis"],
                row["both_hosts_eligible"],
                row["public_redistribution"],
            ),
            tuple(row["notices_json"]),
        )
    )
    # The whole route, so that another file cannot pass under an unchanged record.
    route = f" in {component.path} at STEPBible-Data commit {component.commit}"
    if (
        not row["terms_basis"].endswith(route)
        or row["notices_json"][0] != component.identity().attribution
    ):
        raise RecordError(
            f"Recipe {recipe['id']} does not state this file's admission record"
        )
    return row


@dataclass(frozen=True)
class ComponentFetch:
    """Module entry points for one reviewed STEPBible component fetch recipe."""

    recipe: Mapping[str, Any]
    component: Component
    admission: Mapping[str, Any]

    @classmethod
    def from_recipe(cls, recipe: Mapping[str, Any]) -> "ComponentFetch":
        registry = AdapterRegistry()
        registry.register(DECLARATION)
        registry.resolve(dict(recipe))
        component = Component.from_parameters(recipe["parameters"])
        if (
            recipe["native_extent"] != {"component": component.component}
            or recipe["capabilities"] != []
            or recipe.get("dependencies") != [component.acquisition_id]
            or recipe.get("task_inputs") != component.task_inputs()
            or [(unit["unit_id"], unit["kind"]) for unit in recipe["units"]]
            != [("acquire", "acquire")]
        ):
            raise RecordError(
                f"Recipe {recipe['id']} does not match its STEPBible component"
            )
        return cls(recipe, component, _stated_admission(recipe, component))

    def declares(self, reference: Mapping[str, Any], kind: str) -> bool:
        """Inputs this reviewed recipe vouches for before they are saved: the acquisition route,
        and the source revision that fetching creates."""
        return self.component.declares_acquisition(reference) or (
            reference.get("kind") == "source_revision"
            and reference.get("id") == self.component.revision_id
            and set(reference) == {"kind", "id"}
        )

    def read_original(self, job: Mapping[str, Any], storage: Any) -> tuple[bytes, str]:
        """Read the admitted pinned file only, using the original's normal verifier."""
        component = self.component
        component.check_inputs(job)
        saved = storage.read_row("admission", self.admission["id"])
        if saved is None or dict(saved) != comparable("admission", self.admission):
            raise RecordError("No matching retained original and admission")
        try:
            original = component.check_original(
                storage.read_blob(component.original_key)
            )
        except KeyError:
            raise RecordError("The retained original is missing") from None
        return original, f"{component.component}.txt"

    def acquire(self, job: Mapping[str, Any], storage: Any) -> RecordSet:
        """Retain the pinned original privately and register its source and admission records.

        A saved admission record fixes which file this revision and component are: when the
        recipe states another one, nothing is downloaded or saved.
        """
        component = self.component
        component.check_inputs(job)
        saved = storage.read_row("admission", self.admission["id"])
        if saved is not None and dict(saved) != comparable("admission", self.admission):
            raise RecordError(
                f"Another file or admission is recorded for {component.revision_id} "
                f"{component.component}; nothing was saved under it. Using this one needs "
                "a new source revision with its own admission"
            )
        self._keep(storage)
        records = RecordSet()
        for row in component.identity().rows():
            records.add("source_node", row)
        records.add("admission", dict(self.admission))
        return records

    def _keep(self, storage):
        """Keep and verify the exact pinned input, shared by both contract handlers."""
        component = self.component
        key = component.original_key
        try:
            return component.check_original(storage.read_blob(key))
        except (KeyError, RecordError):
            route = Route(
                component.acquisition_id,
                component.url,
                frozenset({RAW_HOST}),
                component.byte_count,
                component.sha256,
            )
            data, _ = fetch_original(route)
            data = component.check_original(data)
            storage.put_blob(key, data)
            return component.check_original(storage.read_blob(key))

    def acquire_direct(self, job, storage, recheck):
        component = self.component
        component.check_inputs(job)
        registered = direct.registered_original(
            storage, component.revision_id, component.component
        )
        if registered:
            direct.check_registered(registered, self.admission, component.url)
        else:
            direct.admission_decision(
                job, component.revision_id, component.acquisition_id, self.admission
            )
        data = self._keep(storage)
        identity = component.identity()
        source = direct.Source(
            component.source.key,
            identity.work.id,
            identity.edition.id,
            identity.representation.id,
            "bible",
            (component.source.language, "aramaic")
            if component.source.key == "tahot"
            else (component.source.language,),
            f"stepbible-{component.source.key}:{component.source.versification}",
            identity.attribution,
            component.source.base_text,
        )
        original = direct.Original(
            component.revision_id,
            component.component,
            identity.origin,
            component.url,
            component.original_key,
            component.sha256,
            len(data),
            f"git-commit:{component.commit}",
        )
        direct.register(
            storage,
            job,
            source,
            original,
            self.admission,
            component.acquisition_id,
            recheck,
        )

    def read_original_direct(self, job, storage):
        component = self.component
        component.check_inputs(job)
        saved = direct.check_registered(
            direct.registered_original(
                storage, component.revision_id, component.component
            ),
            self.admission,
            component.url,
        )
        if saved["locator"] != component.original_key:
            raise RecordError("Registered original differs from pinned recipe")
        return component.check_original(
            direct.read_registered(storage, saved)
        ), f"{component.component}.txt"
