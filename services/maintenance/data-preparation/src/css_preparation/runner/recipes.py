"""Fixed, reviewed registry from a job's `recipe_revision` to Preparation modules.

Jobs select a registered recipe by identity; they never name modules, scripts or
branches. The registry is built from the reviewed recipe files in `collection/recipes/`
(including the isolated target subdirectory) and the declared adapters. An unknown recipe is
refused; a recipe file that does not resolve stops the runner rather than being skipped.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
import json
from pathlib import Path
from typing import Any, Callable, Mapping

from ..adapters import AdapterDeclaration
from ..acquire.direct import Source
from ..adapters.stepbible.source import Component
from ..adapters.direct_retained import METHOD as DIRECT_RETAINED, RetainedScopeRecipe
from ..adapters.usfm import DECLARATION as USFM, UsfmRecipe
from ..adapters.stepbible import DECLARATION as STEPBIBLE, BookRecipe
from ..adapters.stepbible.direct_recipe import DirectBookRecipe
from ..adapters.stepbible.direct_shards import METHOD as DIRECT_TAGGED
from ..adapters.stepbible.fetch import DECLARATION as STEPBIBLE_FETCH, ComponentFetch
from ..adapters.acquire_only import DECLARATION as ACQUIRE_ONLY, AcquireRecipe
from ..adapters.step_aids import DECLARATION as LANGUAGE_AIDS, AidRecipe
from ..adapters.character_statement import (
    DECLARATION as CHARACTER_STATEMENT,
    StatementRecipe,
)
from ..adapters.lxx_editions import DECLARATION as LXX_EDITIONS, EditionRecipe
from ..adapters.passage_lookup import DECLARATION as PASSAGE_LOOKUP, LookupRecipe
from ..prepare.evidence import NativeText
from ..prepare.records import RecordSet
from ..validation import SCHEMAS

RECIPE_DIRECTORY = SCHEMAS.parent / "collection" / "recipes"


@dataclass(frozen=True)
class Recipe:
    """Module entry points for one recipe revision. `storage` is the run's CloudflareStorage.

    `declares(reference, kind)` is a fetch recipe's own inputs that are not saved: its
    acquisition route, and the source revision its acquire unit creates.
    `read_expected(job, storage)` rebuilds, for the quality check, the rows a recipe's outputs
    must hold (reader references, language-aid entries, statements, passage lookup).
    `rebuild_evidence(storage)` rebuilds a book recipe's evidence outputs in memory, for a
    recipe that reads them.
    """

    acquire: Callable[[dict[str, Any], Any], RecordSet] | None = None
    prepare: Callable[[dict[str, Any], Any], RecordSet] | None = None
    read_source: Callable[[str, Any], NativeText] | None = None
    declares: Callable[[Mapping[str, Any], str], bool] | None = None
    read_expected: Callable[[Mapping[str, Any], Any], RecordSet] | None = None
    rebuild_evidence: Callable[[Any], RecordSet] | None = None
    acquire_direct: Callable | None = None
    read_original_direct: Callable | None = None
    read_original: Callable[[Mapping[str, Any], Any], tuple[bytes, str]] | None = None
    run_scope: (
        Callable[[dict[str, Any], Any, str, Callable[[], None]], dict[str, Any]] | None
    ) = None


def _step_book(value: Mapping[str, Any]) -> Recipe:
    book = BookRecipe.from_recipe(value)
    return Recipe(
        prepare=book.prepare,
        read_source=book.read_source,
        read_expected=book.read_reader_references
        if book.maps_reader_references
        else None,
        rebuild_evidence=book.rebuild_evidence,
    )


def _direct_book(value: Mapping[str, Any]) -> Recipe:
    bound = DirectBookRecipe.from_recipe(value)
    return Recipe(run_scope=bound.run_scope)


def _usfm_book(value: Mapping[str, Any]) -> Recipe:
    book = UsfmRecipe.from_recipe(value)
    return Recipe(
        prepare=book.prepare,
        read_source=book.read_source,
        read_expected=book.read_reader_references if book.reader else None,
    )


def _edition_book(value: Mapping[str, Any]) -> Recipe:
    book = EditionRecipe.from_recipe(value)
    return Recipe(
        prepare=book.prepare,
        read_source=book.read_source,
        read_expected=book.read_reader_references if book.reader else None,
    )


def _fetch(fetch: AcquireRecipe | ComponentFetch) -> Recipe:
    return Recipe(
        acquire=fetch.acquire,
        declares=fetch.declares,
        read_original=fetch.read_original,
        acquire_direct=fetch.acquire_direct,
        read_original_direct=fetch.read_original_direct,
    )


def _aid(value: Mapping[str, Any]) -> Recipe:
    source = AidRecipe.from_recipe(value)
    return Recipe(
        prepare=source.prepare,
        read_source=source.read_source,
        read_expected=source.read_aid_entries,
    )


def _statement(value: Mapping[str, Any]) -> Recipe:
    statement = StatementRecipe.from_recipe(value)
    return Recipe(
        prepare=statement.prepare,
        read_source=statement.read_source,
        read_expected=statement.read_statements,
    )


def _lookup(value: Mapping[str, Any], recipes: Mapping[str, Recipe]) -> Recipe:
    text, reader = (
        recipes.get(value["parameters"][key])
        for key in ("text_recipe", "reader_recipe")
    )
    lookup = LookupRecipe.from_recipe(
        value,
        text and text.rebuild_evidence,
        reader and reader.rebuild_evidence,
    )
    return Recipe(
        prepare=lookup.prepare,
        read_source=text.read_source,
        read_expected=lookup.read_expected,
    )


def _key(adapter: AdapterDeclaration) -> tuple[str, str]:
    return adapter.name, adapter.method_version


ADAPTERS = {
    ("direct-retained", DIRECT_RETAINED): lambda value: Recipe(
        run_scope=RetainedScopeRecipe.from_recipe(value).run_scope
    ),
    ("stepbible-direct", DIRECT_TAGGED): _direct_book,
    _key(STEPBIBLE): _step_book,
    _key(STEPBIBLE_FETCH): lambda value: _fetch(ComponentFetch.from_recipe(value)),
    _key(ACQUIRE_ONLY): lambda value: _fetch(AcquireRecipe.from_recipe(value)),
    _key(LANGUAGE_AIDS): _aid,
    _key(CHARACTER_STATEMENT): _statement,
    _key(USFM): _usfm_book,
    _key(LXX_EDITIONS): _edition_book,
}
# Recipes that read what other recipes prepare; they are bound after those.
DERIVED = {_key(PASSAGE_LOOKUP): _lookup}


def _target_sources(values):
    """Use reviewed build declarations for source roles, not inferred archive names."""
    result = {}

    def add(revision, source, component):
        entry = (source, component)
        if revision in result and result[revision] != entry:
            raise ValueError("Conflicting retained source declaration")
        result[revision] = entry

    for value in values:
        params = value.get("parameters", {})
        name = value.get("adapter", {}).get("name")
        if name == "stepbible-direct" and params.get("source_revision"):
            component = Component.from_parameters(
                {k: v for k, v in params.items() if k != "lexicon_inputs"}
            )
            profile = component.source
            key = profile.key
            source = Source(
                key,
                key,
                f"{key}:{profile.edition}",
                f"{key}:{profile.edition}:tagged-text",
                "bible",
                (profile.language,),
                f"stepbible-{key}:{profile.versification}",
                profile.title,
                profile.base_text,
            )
            add(component.revision_id, source, component.component)
        elif name == "language-aids":
            component = params["component"]
            key = (
                "aid:proper-names"
                if component == "tipnr"
                else "aid:morphology"
                if component in ("tehmc", "tegmc")
                else "aid:lexicons"
            )
            source = Source(
                key,
                key,
                key,
                f"{key}:entries",
                "aid",
                ("hebrew", "aramaic", "greek"),
                "native",
                "Source-attributed study aids",
            )
            add(params["source_revision"], source, component)
        elif name == "direct-retained" and params.get("kind") != "aid":
            key = params["component"]
            kind = params["kind"]
            source = Source(
                key,
                key,
                key,
                key,
                "bible" if kind == "amalgam" else kind,
                tuple(params.get("languages", [])),
                params.get("native_scheme", "native"),
                params.get(
                    "attribution",
                    "Owner-approved statement" if kind == "statement" else key,
                ),
            )
            add(params["source_revision"], source, key)
    return result


def load_recipes(directory: Path = RECIPE_DIRECTORY) -> dict[str, Recipe]:
    recipes: dict[str, Recipe] = {}
    derived = []
    seen: set[str] = set()
    # Target recipes must not become legacy Control recipe-family members.
    paths = [*directory.glob("*.json"), *directory.glob("target/*.json")]
    values = [
        (path, json.loads(path.read_text(encoding="utf-8"))) for path in sorted(paths)
    ]
    targets = _target_sources([value for _, value in values])
    for path, value in values:
        if not isinstance(value, dict) or path.stem != value.get("id"):
            raise ValueError(
                f"Recipe file {path.name} does not hold recipe {path.stem}"
            )
        adapter = value.get("adapter", {})
        identity = (adapter.get("name"), adapter.get("method_version"))
        if value["revision"] in seen:
            raise ValueError(f"Recipe revision {value['revision']} is declared twice")
        seen.add(value["revision"])
        if identity in DERIVED:
            derived.append((DERIVED[identity], value))
            continue
        bind = ADAPTERS.get(identity)
        if bind is None:
            raise ValueError(f"Recipe {path.stem} names no registered adapter")
        if identity == _key(ACQUIRE_ONLY):
            acquire = AcquireRecipe.from_recipe(value)
            recipes[value["revision"]] = _fetch(
                replace(
                    acquire, target=targets.get(acquire.manifest["source_revision"])
                )
            )
        else:
            recipes[value["revision"]] = bind(value)
    for bind_derived, value in derived:
        recipes[value["revision"]] = bind_derived(value, recipes)
    return recipes


RECIPES: dict[str, Recipe] = load_recipes()


def declared_input(
    reference: Mapping[str, Any],
    kind: str,
    recipe: Recipe | None,
    recipes: Mapping[str, Recipe],
) -> bool:
    """Does a reviewed recipe vouch for a job input that is not saved?

    The unit's own recipe declares what its acquire unit reads and creates. An acquisition
    route is never saved: it counts when any reviewed fetch recipe declares it (DP-05).
    Control gives every unit of a task all its inputs, so the build units of a task that
    fetches first name that route too.
    """

    def declares(candidate: Recipe | None, unit_kind: str) -> bool:
        return (
            candidate is not None
            and candidate.declares is not None
            and candidate.declares(reference, unit_kind)
        )

    return declares(recipe, kind) or (
        reference.get("kind") == "acquisition"
        and any(declares(other, "acquire") for other in recipes.values())
    )
