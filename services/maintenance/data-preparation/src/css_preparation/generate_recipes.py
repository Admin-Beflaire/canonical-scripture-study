"""Regenerate committed recipe files from reviewed variables without source bytes."""

from __future__ import annotations

from pathlib import Path
import re
import sys
from typing import Any, Iterator

from .adapters.stepbible.recipes import book_recipe, dumps, fetch_recipe
from .adapters.stepbible.source import Component
from .adapters.stepbible.direct_shards import METHOD as DIRECT_METHOD
from .adapters.usfm import CAPABILITIES as USFM_CAPABILITIES, DECLARATION as USFM
from .adapters.usfm.source import book_units, preparation_basis
from .recipe_source import COLLECTION, DIRECTORY, read_json
from .recipe_templates import (
    fetch_template,
    lookup_template,
    native_units,
    reader_template,
    text_template,
)

GENERATED = re.compile(
    r"stepbible-(?:tahot-|tagnt-|lxx-|fetch-)|lxx-[a-z0-9]+-fetch$|web-usfm-2020(?:-|$)"
)


def _step_recipes(source: dict[str, Any]) -> Iterator[dict[str, Any]]:
    profile = source.get("profile", "1")
    variables = source["profiles"][profile]
    components = {
        key: Component.from_parameters(
            {
                **values,
                "source": variables["key"],
                "source_profile": profile,
                "commit": source["commit"],
                "component": key,
            }
        )
        for key, values in source["components"].items()
    }
    revision = source["recipe_revision"]
    for component in components.values():
        yield fetch_recipe(component, revision)
    yield from _book_recipes(
        source, variables, lambda config: components[config["component"]], revision
    )


def _book_recipes(
    source: dict[str, Any],
    variables: dict[str, Any],
    component_of: Any,
    revision: int,
) -> Iterator[dict[str, Any]]:
    """The text, reader and lookup recipes of every book of a tagged-text source."""
    if tuple(variables["books"]) != tuple(source["books"]):
        raise ValueError("STEPBible book extents must follow the declared book order")
    for book, config in source["books"].items():
        component = component_of(config)
        units = native_units(book, config["chapters"])
        text = book_recipe(
            component, book, units, revision=config.get("revision", revision)
        )
        reader = book_recipe(
            component,
            book,
            units,
            revision=config.get("reader_revision", revision),
            joins=config.get("reader_join_groups", []),
        )
        rows = config.get("lookup_rows", {})
        yield from (text, reader, lookup_template(text, reader, rows))


def _acquire_recipe(
    recipe_id: str, name: str, manifest: dict[str, Any]
) -> dict[str, Any]:
    """The acquire-only recipe of one manifest."""
    return fetch_template(
        {
            "id": recipe_id,
            "revision": manifest["manifest_revision"],
            "adapter": {"name": "acquire-only", "method_version": "acquire-only/1"},
            "input_format": "archive/opaque",
            "parameters": {"manifest": name},
            "native_extent": {"component": manifest["source_revision"]},
            "dependencies": [manifest["manifest_revision"]],
            "manifest_revision": manifest["manifest_revision"],
        }
    )


def _retained_recipes(source: dict[str, Any]) -> Iterator[dict[str, Any]]:
    """Books built outside STEPBible-Data in its layout (the LXX): each is acquired by its own
    acquire-only manifest and prepared like a STEPBible book."""
    variables = source["profiles"]["1"]
    for config in source["books"].values():
        manifest = read_json(COLLECTION / "manifests" / config["manifest"])
        yield _acquire_recipe(
            manifest["manifest_revision"].split("/")[0], config["manifest"], manifest
        )

    def component_of(config: dict[str, Any]) -> Component:
        manifest = read_json(COLLECTION / "manifests" / config["manifest"])
        return Component.from_parameters(
            {
                "source": variables["key"],
                "source_revision": manifest["source_revision"],
                "acquisition": manifest["manifest_revision"],
                "component": manifest["source_revision"].split(":")[0],
                "sha256": manifest["expected_sha256"],
                "byte_count": manifest["byte_count"],
                "editions": config["editions"],
            }
        )

    yield from _book_recipes(source, variables, component_of, source["recipe_revision"])


def _usfm_book(
    name: str, source: dict[str, Any], manifest: dict[str, Any], book: str, reader: bool
) -> dict[str, Any]:
    cfg = source["books"][book]
    units = book_units(book, cfg)
    recipe_id = f"{name}-{book.lower()}" + ("-reader" if reader else "")
    revision = cfg.get("reader_revision" if reader else "revision", source["revision"])
    recipe = {
        "id": recipe_id,
        "revision": f"{recipe_id}/{revision}",
        "adapter": {"name": USFM.name, "method_version": USFM.method_version},
        "input_format": "archive/usfm",
        "parameters": {
            "variables": name,
            "archive_sha256": source["analysis_report"]["archive_sha256"],
            "member_sha256": cfg["sha256"],
            "basis_sha256": preparation_basis(source, manifest, book, reader),
        },
        "native_extent": {
            "book": book,
            "coordinate_version": source["coordinate_version"],
        },
        "capabilities": list(USFM_CAPABILITIES),
        "dependencies": [manifest["manifest_revision"]],
        "task_inputs": [
            {"kind": "acquisition", "id": manifest["manifest_revision"]},
            {"kind": "source_revision", "id": manifest["source_revision"]},
        ],
        "manifest_revision": manifest["manifest_revision"],
    }
    if not reader:
        return text_template(recipe, units)
    joined = [
        list(dict.fromkeys(segment[0] for segment in link["segments"]))
        for link in cfg["reader_mapping"]["links"].values()
    ]
    return reader_template(recipe, units, [group for group in joined if len(group) > 1])


def _usfm_recipes(name: str, source: dict[str, Any]) -> Iterator[dict[str, Any]]:
    manifest = read_json(COLLECTION / "manifests" / source["manifest"])
    yield _acquire_recipe(name, source["manifest"], manifest)
    for book, config in source["books"].items():
        yield _usfm_book(name, source, manifest, book, reader=False)
        if "reader_mapping" in config:
            yield _usfm_book(name, source, manifest, book, reader=True)


def generated_recipes(directory: Path = DIRECTORY) -> dict[str, dict[str, Any]]:
    recipes: dict[str, dict[str, Any]] = {}
    for path in sorted(directory.glob("*.json")):
        source = read_json(path)
        if source["kind"] == "stepbible-tagged":
            items = _step_recipes(source)
        elif source["kind"] == "stepbible-retained":
            items = _retained_recipes(source)
        elif source["kind"] == "usfm-text":
            items = _usfm_recipes(path.stem, source)
        else:
            raise ValueError(f"Unknown recipe variables format in {path.name}")
        for recipe in items:
            name = recipe["id"]
            if name in recipes:
                raise ValueError(f"Recipe {name} is generated twice")
            recipes[name] = recipe
    return recipes


def committed_generated(collection: Path = COLLECTION) -> dict[str, dict[str, Any]]:
    return {
        path.stem: read_json(path)
        for path in (collection / "recipes").glob("*.json")
        if GENERATED.match(path.stem)
    }


DIRECT_BOOK = re.compile(r"stepbible-(?:tahot|tagnt|lxx)-[a-z0-9]+$")
DIRECT_CAPS = [
    "source_context",
    "reader_reference",
    "word_exact",
    "form_exact",
    "lemma_exact",
    "grammar_exact",
]


def _direct_units(extent, correction):
    def unit(name, operation, dependencies, **extra):
        quality = operation in ("quality", "correct-check")
        return {
            "unit_id": name,
            "kind": "quality" if quality else "prepare",
            "native_extent": {**extent, "operation": operation, **extra},
            "depends_on": dependencies,
            **({"required_capabilities": DIRECT_CAPS} if quality else {}),
        }

    if correction:
        return [
            unit("correct", "correct", [], max_records=100),
            unit("quality", "correct-check", ["correct"], max_records=100),
        ]
    return [
        unit("shard", "shard", []),
        unit("reference", "reference", ["shard"]),
        unit("word", "index", ["shard"], families=["word"]),
        unit("analysis", "index", ["shard"], families=["form", "lemma", "grammar"]),
        unit("stage", "stage", ["shard", "reference", "word", "analysis"]),
        unit("quality", "quality", ["stage"]),
    ]


def generated_target_recipes(legacy, collection=COLLECTION):
    """Expand the existing reviewed book pins into target-only recipe files."""
    aid = read_json(collection / "recipes/language-aids-tbesg.json")["parameters"]
    lexicon = {key: aid[key] for key in ("source_revision", "component", "commit")}
    result = {}
    for name, book in legacy.items():
        if not DIRECT_BOOK.fullmatch(name):
            continue
        parameters = dict(book["parameters"])
        dependencies = list(book["dependencies"])
        inputs = list(book["task_inputs"])
        if parameters["source"] == "lxx":
            parameters["lexicon_inputs"] = [lexicon]
            revision = lexicon["source_revision"]
            dependencies.append(revision)
            inputs.append({"kind": "source_revision", "id": revision})
        for correction in (False, True):
            identity = "direct-" + name + ("-correction" if correction else "")
            extent = book["native_extent"]
            result[identity] = {
                **book,
                "id": identity,
                "revision": identity + "/" + book["revision"].split("/", 1)[1] + "/1",
                "adapter": {
                    "name": "stepbible-direct",
                    "method_version": DIRECT_METHOD,
                },
                "parameters": parameters,
                "capabilities": DIRECT_CAPS,
                "dependencies": dependencies,
                "task_inputs": inputs,
                "units": _direct_units(extent, correction),
            }
    return result


def committed_target_recipes(collection=COLLECTION):
    return {
        path.stem: read_json(path)
        for path in (collection / "recipes/target").glob("direct-stepbible-*.json")
    }


def main() -> None:
    """Update generated files while leaving standalone recipes alone."""
    generated = generated_recipes()
    existing = committed_generated()
    for folder, wanted, present in (
        ("recipes", generated, existing),
        (
            "recipes/target",
            generated_target_recipes(generated),
            committed_target_recipes(),
        ),
    ):
        for name in sorted(present.keys() - wanted.keys()):
            print(
                f"Remove retired generated recipe: {folder}/{name}.json",
                file=sys.stderr,
            )
        for name, recipe in wanted.items():
            if present.get(name) != recipe:
                (COLLECTION / folder / f"{name}.json").write_text(
                    dumps(recipe), encoding="utf-8"
                )


if __name__ == "__main__":
    main()
