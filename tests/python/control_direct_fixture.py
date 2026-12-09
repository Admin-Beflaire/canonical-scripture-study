"""Synthetic external source + local D1/R2 transport for the connected Candidate test.

No original registration, scope, checkpoint or publication is seeded.
"""

import json
from pathlib import Path
import sqlite3
import sys
from unittest.mock import patch

from css_preparation.adapters.stepbible.recipes import book_recipe, fetch_recipe
from css_preparation.executor import ControlState
from css_preparation.generate_recipes import generated_target_recipes
from css_preparation.runner.__main__ import run_job
from css_preparation.runner.cloudflare import CloudflareStorage
from css_preparation.runner.recipes import Recipe
from css_preparation.adapters.stepbible.fetch import ComponentFetch
from css_preparation.adapters.stepbible.direct_recipe import DirectBookRecipe
from test_direct_preparation import headed
import stepbible_fixture as fixture
from test_scope_candidate import Storage
from test_active_scope_schema import ROOT


def parameters():
    component, raw = fixture.component("tahot", headed("tahot"))
    acquire = fetch_recipe(component)
    legacy = book_recipe(component, "Exo", ["Exo.1.1", "Exo.1.3"])
    targets = generated_target_recipes({legacy["id"]: legacy})
    target = targets["direct-" + legacy["id"]]
    correction = targets["direct-" + legacy["id"] + "-correction"]
    return raw, acquire, target, correction


class BucketStorage(Storage):
    registered_scope = CloudflareStorage.registered_scope
    registered = CloudflareStorage.registered
    receipt_store = CloudflareStorage.receipt_store

    def __init__(self, db, root):
        super().__init__(db)
        self.root = root

    def file(self, key):
        private = key.startswith(("originals/", "analysis-reports/", "prepared/"))
        return self.root / ("inputs" if private else "serving") / key

    def put_blob(self, key, data):
        file = self.file(key)
        file.parent.mkdir(parents=True, exist_ok=True)
        if file.exists():
            if file.read_bytes() != data:
                raise ValueError("Immutable fixture object differs")
        else:
            file.write_bytes(data)

    def read_blob(self, key):
        file = self.file(key)
        if not file.exists():
            raise KeyError("Missing fixture object")
        return file.read_bytes()


def main():
    raw, acquisition, target, correction = parameters()
    root = Path(sys.argv[1])
    with sqlite3.connect(root / "data.db") as db:
        db.execute("PRAGMA foreign_keys=ON")
        if sys.argv[2] == "init":
            for path in sorted((ROOT / "schemas/migrations").glob("*.sql")):
                if path.name >= "0025":
                    db.executescript(path.read_text())
            print(
                json.dumps(
                    {
                        f"collection/recipes/{acquisition['id']}.json": acquisition,
                        f"collection/recipes/target/{target['id']}.json": target,
                        f"collection/recipes/target/{correction['id']}.json": correction,
                    }
                )
            )
            return
        request = json.load(sys.stdin)
        job_text, state = request["job"], ControlState(**request["state"])
        job = json.loads(job_text)
        fetch = ComponentFetch.from_recipe(acquisition)
        build = DirectBookRecipe.from_recipe(target)
        recipes = {
            acquisition["revision"]: Recipe(
                declares=fetch.declares,
                acquire_direct=fetch.acquire_direct,
                read_original_direct=fetch.read_original_direct,
            ),
            target["revision"]: Recipe(run_scope=build.run_scope),
            correction["revision"]: Recipe(
                run_scope=DirectBookRecipe.from_recipe(correction).run_scope
            ),
        }

        class Control:
            def read_state(self, *_args, **_kwargs):
                return state

        storage = BucketStorage(db, root)
        with patch(
            "css_preparation.adapters.stepbible.fetch.fetch_original",
            return_value=(raw, None),
        ):
            result = run_job(
                job_text,
                job["kind"],
                run_id=state.run_id,
                control=Control(),
                storage=storage,
                recipes=recipes,
            )
        print(json.dumps(result))


if __name__ == "__main__":
    main()
