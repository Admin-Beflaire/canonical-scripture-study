"""Exercise independently dispatched target operations and their checked readback."""

from copy import deepcopy
import hashlib
import json
from pathlib import Path
import unittest

from css_preparation.adapters.language_aid_entries import step_entries
from css_preparation.adapters.stepbible.direct_recipe import DirectBookRecipe
from css_preparation.adapters.stepbible.direct_shards import METHOD
from css_preparation.executor import ControlState
from css_preparation.executor.records import RecordStore
from css_preparation.executor.scope_records import original_identity
from css_preparation.prepare.direct import ScopeInput
from css_preparation.prepare.direct_entries import aid_candidate, merge_aid_rows
from css_preparation.executor.scope_candidate import stage_candidate, verify_candidate
from css_preparation.runner.__main__ import run_job
from css_preparation.runner.recipes import RECIPES, Recipe
import stepbible_fixture as fixture
import test_active_scope_schema as schema
from test_direct_preparation import headed, retained_lxx_fixture
import test_stepbible_lexicon as lex
import test_stepbible_lsj as lsj
import test_stepbible_morphology as morph
import test_oshb_bdb as bdb
import test_tipnr as tipnr
from test_runner_main import WIRE
from test_scope_candidate import Storage


class TargetStorage(Storage):
    def __init__(self, db, component, raw):
        super().__init__(db)
        self.component = component
        self.blobs[component.original_key] = raw
        self.original_reads = 0

    def read_blob(self, key):
        if key == self.component.original_key:
            self.original_reads += 1
        return super().read_blob(key)

    def receipt_store(self):
        def save(data):
            digest = hashlib.sha256(data).hexdigest()
            self.put_blob(f"receipt/{digest}", data)
            return {
                "artifact_id": f"receipt:{digest[:32]}",
                "sha256": digest,
                "byte_count": len(data),
            }

        return RecordStore(save, lambda ref: self.read_blob(f"receipt/{ref['sha256']}"))

    def registered_scope(self, ref):
        if ref["kind"] == "source_revision":
            return bool(
                self.select(
                    "SELECT id FROM eligible_component WHERE source_revision_id = ?",
                    [ref["id"]],
                )
            )
        if ref["kind"] == "artifact":
            data = self.blobs.get(f"receipt/{ref['sha256']}")
            return data is not None and len(data) == ref["byte_count"]
        return False


class Dispatch:
    def __init__(self, job):
        self.job = job

    def read_state(self, task_id, unit_id, attempt, *, run_id, job_input_basis):
        job = self.job
        return ControlState(
            task_id,
            job["task_revision"],
            "running",
            job["basis_digest"],
            unit_id,
            attempt,
            job["task_revision"],
            job_input_basis,
            run_id,
            "dispatched",
        )


class DirectRecipeTests(unittest.TestCase):
    def setup_source(self, source, raw, parameters, book):
        legacy, _, _ = fixture.recipe()
        self.source = source
        self.extent = {"book": book, "coordinate_version": source.coordinate_version}
        plan = {
            **legacy,
            "id": "synthetic-direct",
            "revision": "synthetic-direct/1",
            "adapter": {"name": "stepbible-direct", "method_version": METHOD},
            "native_extent": self.extent,
            "parameters": parameters,
            "task_inputs": source.task_inputs(),
            "dependencies": [source.acquisition_id],
            "units": [],
        }
        for revision in dict.fromkeys(
            item["source_revision"] for item in parameters.get("lexicon_inputs", [])
        ):
            plan["task_inputs"].append({"kind": "source_revision", "id": revision})
            plan["dependencies"].append(revision)
        for unit, operation, extra in (
            ("shard", "shard", {}),
            ("reference", "reference", {}),
            ("word", "index", {"families": ["word"]}),
            ("analysis", "index", {"families": ["form", "lemma", "grammar"]}),
            ("stage", "stage", {}),
            ("quality", "quality", {}),
            ("correct", "correct", {"max_records": 100}),
            ("correct-check", "correct-check", {"max_records": 100}),
        ):
            plan["units"].append(
                {
                    "unit_id": unit,
                    "kind": "quality"
                    if operation in ("quality", "correct-check")
                    else "prepare",
                    "native_extent": {**self.extent, "operation": operation, **extra},
                    "depends_on": [],
                }
            )
        self.plan = plan
        self.extra_constraints = {}
        self.bound = DirectBookRecipe.from_recipe(plan)
        model = schema.ActiveScopeSchemaTests()
        model.setUp()
        self.addCleanup(model.doCleanups)
        self.storage = TargetStorage(model.db, source, raw)
        self.model = model
        model.insert(
            "source",
            id="direct-source",
            source_key="direct-source",
            work_id="work",
            edition_id="edition",
            representation_id="representation",
            kind="bible",
            languages_json=json.dumps([source.source.language]),
            native_scheme=source.coordinate_version,
            attribution_json="{}",
        )
        model.insert(
            "scope", id="direct-scope", source_id="direct-source", native_scope=book
        )
        model.insert(
            "source_component",
            id="direct-component",
            source_id="direct-source",
            source_revision_id=source.revision_id,
            component=source.component,
            origin="synthetic",
            input_identity=original_identity(
                source.original_key, source.sha256, source.byte_count
            ),
            attribution_json='{"attribution":"Synthetic registered attribution"}',
            terms_basis="synthetic fixture only",
            notices_json='["Synthetic fixture notice"]',
            restrictions_json="[]",
            admission_ref="fixture-admission",
            retention_allowed=1,
            preparation_allowed=1,
            both_hosts_eligible=1,
            public_redistribution="not_allowed",
            visibility="study",
        )

    def execute(
        self,
        unit,
        dependencies=(),
        candidate=None,
        *,
        constraints=None,
        registered=False,
        expected_state="succeeded",
    ):
        planned = next(item for item in self.plan["units"] if item["unit_id"] == unit)
        job = deepcopy(WIRE["job_input"])
        job.update(
            contract_version="maintenance-job/2",
            recipe_revision=self.plan["revision"],
            task_id="direct-task",
            unit_id=unit,
            kind=planned["kind"],
            native_extent=planned["native_extent"],
            input_refs=self.plan["task_inputs"],
            dependency_refs=list(dependencies),
            checkpoint_ref=None,
            required_capabilities=[],
            constraints={
                "scope_id": "direct-scope",
                "generation": 1,
                "expected_scope_basis": None,
            },
        )
        if candidate is not None:
            job["constraints"]["candidate_basis"] = candidate
        job["constraints"].update(self.extra_constraints)
        job["constraints"].update(constraints or {})
        result = run_job(
            json.dumps(job),
            job["kind"],
            run_id="987654321",
            control=Dispatch(job),
            storage=self.storage,
            recipes=RECIPES
            if registered
            else {
                self.plan["revision"]: Recipe(
                    run_scope=self.bound.run_scope,
                    declares=lambda ref, kind: self.source.declares_acquisition(ref),
                )
            },
        )
        self.assertEqual(result["state"], expected_state, result["diagnostics"])
        if expected_state == "succeeded":
            self.assertEqual(result["checkpoint_ref"], result["output_refs"][0])
        return result

    def setup_hebrew(self):
        source, raw = fixture.component("tahot", headed("tahot"))
        self.setup_source(
            source,
            raw,
            {
                "source": "tahot",
                "commit": source.commit,
                "component": source.component,
                "path": source.path,
                "sha256": source.sha256,
                "byte_count": source.byte_count,
            },
            "Exo",
        )

    def check_recipe(self):
        shard = self.execute("shard")["output_refs"][0]
        reference = self.execute("reference", [shard])["output_refs"][0]
        word = self.execute("word", [shard])["output_refs"][0]
        analysis = self.execute("analysis", [shard])["output_refs"][0]
        result = self.execute("stage", [shard, reference, word, analysis])
        self.assertEqual(self.storage.original_reads, 1)
        self.assertEqual(self.storage.select("SELECT * FROM active_passage", []), [])
        receipt = json.loads(
            self.storage.receipt_store().load(result["output_refs"][0])
        )
        basis = receipt["payload"]["candidate_basis"]
        quality = self.execute("quality", [result["output_refs"][0]], basis)
        self.assertEqual(quality["quality_receipt_ref"], quality["output_refs"][0])
        self.assertEqual(self.storage.original_reads, 2)
        self.assertEqual(self.storage.select("SELECT * FROM active_passage", []), [])
        return [shard, reference, word, analysis], basis

    def test_lxx_lemma_assignment_reopens_attributed_lexicon_evidence(self):
        source, raw, _ = retained_lxx_fixture()
        lexical = (
            lex.GREEK
            + "G1161\tG1161G =\tG1161G\tδέ\tde\tG:CONJ\tsynthetic\tdefinition\n"
            + "G9000\tG9000G =\tG9000G\tἆ\ta\tG:INJ\tsynthetic\tdefinition\n"
        ).encode()
        digest = hashlib.sha256(lexical).hexdigest()
        declaration = {
            "source_revision": "synthetic-lexicon",
            "component": "tbesg",
            "commit": lex.COMMIT,
        }
        pin = {
            "locator": f"originals/synthetic-lexicon/{digest}/original",
            "sha256": digest,
            "byte_count": len(lexical),
        }
        self.setup_source(
            source,
            raw,
            {
                "source": "lxx",
                "source_revision": source.revision_id,
                "acquisition": source.acquisition_id,
                "component": source.component,
                "sha256": source.sha256,
                "byte_count": source.byte_count,
                "editions": list(source.editions),
                "lexicon_inputs": [declaration],
            },
            "2Sa",
        )
        self.extra_constraints = {"lexicon_originals": {"synthetic-lexicon": pin}}
        self.model.add_scope(
            "lexicon",
            "aid",
            source_revision_id=declaration["source_revision"],
            component=declaration["component"],
            input_identity=original_identity(pin["locator"], digest, len(lexical)),
        )
        self.storage.put_blob(pin["locator"], lexical)
        self.check_recipe()
        header_row = self.storage.select(
            "SELECT object_key, header_length FROM object "
            "WHERE scope_id = 'direct-scope' AND header_length IS NOT NULL",
            [],
        )[0]
        header = json.loads(
            self.storage.read_blob(header_row["object_key"])[
                2 : header_row["header_length"]
            ]
        )
        self.assertEqual(header["attribution"], "Synthetic registered attribution")
        self.assertEqual(header["terms_basis"], "synthetic fixture only")
        self.assertEqual(header["notices"], ["Synthetic fixture notice"])
        keys = self.storage.select(
            "SELECT key FROM exact_key WHERE family = 'lemma' AND scope_id = 'direct-scope'",
            [],
        )
        keys = {row["key"] for row in keys}
        self.assertTrue({"G1161", "ἆ", "G2532"} <= keys)
        self.assertFalse({"δέ", "G0001", "G9000"} & keys)
        note = self.storage.select(
            "SELECT p.byte_start, p.byte_length, o.object_key FROM passage p "
            "JOIN object o ON o.id = p.object_id WHERE p.scope_id = 'direct-scope' "
            "AND p.scheme = ? AND p.reference_key = '2Sa.1.1' AND p.role = 'notes'",
            [source.coordinate_version],
        )[0]
        body = self.storage.read_blob(note["object_key"])
        start = note["byte_start"]
        notes = json.loads(body[start : start + note["byte_length"]])
        link = next(item for item in notes if item["kind"] == "lexicon_lemma_link")
        self.assertEqual(link["key"], "G1161")
        self.assertEqual(link["lemma"], "δέ")
        self.assertEqual(
            link["entries"],
            [
                {
                    "source_revision_id": declaration["source_revision"],
                    "entry_id": f"tbesg:{lex.COMMIT}:G1161G",
                }
            ],
        )
        entries = step_entries("tbesg", lexical, commit=lex.COMMIT)
        aid = aid_candidate(
            ScopeInput(
                "lexicon",
                1,
                "lexicon-v1",
                declaration["source_revision"],
                "synthetic-aid/1",
                "direct-entry/1",
                digest,
                None,
            ),
            merge_aid_rows(
                (),
                [("lexicon-v1", declaration["source_revision"], "greek", entries)],
                "lexicon_entry",
            ),
            "lexicon_entry",
            ["lexicon-v1"],
        )
        stage_candidate(aid, self.storage, lambda: None)
        verify_candidate(aid, self.storage)
        hits = aid.rows("exact_key")
        self.assertEqual(sum(row["key"] == "ἆ" for row in hits), 2)
        self.assertTrue(any(row["key"] == "Ἀλφα" for row in hits))
        self.assertTrue(any(row["key"] == "δέ" for row in hits))
        coverage = self.storage.select(
            "SELECT coverage_json FROM scope_generation WHERE scope_id = 'direct-scope'",
            [],
        )[0]["coverage_json"]["exact_keys"]
        lemma = next(row for row in coverage if row["family"] == "lemma")
        self.assertEqual(lemma["component_ids"], ["direct-component", "lexicon-v1"])
        self.assertTrue(
            all(
                row["component_ids"] == ["direct-component"]
                for row in coverage
                if row["family"] != "lemma"
            )
        )

    def test_checked_correction_dispatch_does_not_publish(self):
        self.setup_hebrew()
        refs, basis = self.check_recipe()
        # Simulate the independently checked Control selection, not a new
        # Preparation publication path.
        self.model.db.execute(
            "UPDATE scope_generation SET quality_receipt = 'quality', "
            "command_scope_receipt = 'scope' WHERE scope_id = 'direct-scope'"
        )
        self.model.db.execute(
            "UPDATE scope SET active_generation = 1 WHERE id = 'direct-scope'"
        )
        shard = json.loads(self.storage.receipt_store().load(refs[0]))["payload"][
            "shards"
        ][0]
        body = self.storage.read_blob(shard["r2_key"])[shard["header_length"] :]
        body = body.replace(b"H1234", b"H2223")
        body_ref = self.storage.receipt_store().save(body)
        constraints = {
            "expected_scope_basis": basis,
            "correction": {
                "chapter": shard["chapter"],
                "expected_sha256": shard["sha256"],
                "body_ref": body_ref,
            },
        }
        writes = self.storage.writes
        proposal = self.execute("correct", refs, constraints=constraints)[
            "output_refs"
        ][0]
        result = json.loads(self.storage.receipt_store().load(proposal))["payload"]
        self.assertEqual(result["batch"]["expected_basis"], basis)
        self.assertEqual(
            {row["table"] for row in result["batch"]["changes"]},
            {"scope_generation", "passage", "exact_key"},
        )
        checked = self.execute(
            "correct-check",
            [*refs, proposal],
            result["batch"]["resulting_basis"],
            constraints=constraints,
        )
        self.assertEqual(checked["quality_receipt_ref"], checked["output_refs"][0])
        self.assertEqual(self.storage.writes, writes)
        self.assertEqual(self.storage.original_reads, 2)
        self.assertEqual(
            self.storage.select(
                "SELECT basis_digest FROM active_scope WHERE scope_id = 'direct-scope'",
                [],
            ),
            [{"basis_digest": basis}],
        )
        # The stored generation digest is unchanged, but an affected row is gone.
        self.model.db.execute(
            "DELETE FROM passage WHERE scope_id = 'direct-scope' "
            "AND scheme = ? AND reference_key = 'Exo.1.1' AND role = 'notes'",
            (self.source.coordinate_version,),
        )
        failed = self.execute(
            "correct-check",
            [*refs, proposal],
            result["batch"]["resulting_basis"],
            constraints=constraints,
            expected_state="failed",
        )
        self.assertIsNone(failed["quality_receipt_ref"])

    def test_all_target_recipes_are_registered(self):
        directory = Path(__file__).resolve().parents[2] / "collection/recipes/target"
        for path in directory.glob("*.json"):
            recipe = json.loads(path.read_text(encoding="utf-8"))
            self.assertIsNotNone(RECIPES[recipe["revision"]].run_scope)

    def test_amalgamated_aids_use_one_index_and_checked_shared_rows(self):
        self.setup_hebrew()
        originals = {
            "tbesh": lex.HEBREW.encode(),
            "tbesg": lex.GREEK.encode(),
            "tehmc": morph.HEBREW.encode(),
            "tegmc": morph.GREEK.encode(),
            "tflsj-0-5624": lsj.BASE.encode(),
            "tflsj-extra": lsj.EXTRA.encode(),
            "bdb": bdb.BDB.encode(),
            "bdb-index": bdb.INDEX.encode(),
            "tipnr": tipnr.SYNTHETIC,
        }
        directory = Path(__file__).resolve().parents[2] / "collection/recipes/target"
        for kind, checks in (
            (
                "lexicons",
                [("hebrew", "H0001", 4), ("greek", "G0001", 4), ("greek", "G0001H", 2)],
            ),
            (
                "morphology",
                [("hebrew", "Vqp3ms", 1), ("greek", "N:ADV--L", 2)],
            ),
            ("proper-names", [("greek", "G1234G", 1)]),
        ):
            with self.subTest(kind=kind):
                self.plan = json.loads(
                    (directory / f"direct-aid-{kind}.json").read_text(encoding="utf-8")
                )
                pins = {}
                sources = self.plan["parameters"]["sources"]
                for i, item in enumerate(sources):
                    revision = item["source_revision"]
                    original = originals[item["component"]]
                    digest = hashlib.sha256(original).hexdigest()
                    locator = f"originals/{revision}/{digest}/original"
                    pin = {
                        "locator": locator,
                        "sha256": digest,
                        "byte_count": len(original),
                    }
                    pins[revision] = pin
                    fields = {
                        "source_revision_id": revision,
                        "component": item["component"],
                        "input_identity": original_identity(**pin),
                    }
                    if i == 0:
                        self.model.add_scope(
                            kind,
                            "aid",
                            native_scope=kind,
                            languages=("hebrew", "aramaic", "greek"),
                            **fields,
                        )
                    else:
                        self.model.component(kind, f"v{i + 1}", **fields)
                    self.storage.put_blob(locator, original)
                constraints = {"scope_id": kind, "originals": pins}
                refs = [
                    self.execute(
                        "source-" + item["component"],
                        constraints=constraints,
                        registered=True,
                    )["output_refs"][0]
                    for item in sources
                ]
                prepared = self.execute(
                    "prepare", refs, constraints=constraints, registered=True
                )["output_refs"][0]
                receipt = json.loads(self.storage.receipt_store().load(prepared))
                basis = receipt["payload"]["candidate_basis"]
                quality = self.execute(
                    "quality",
                    [prepared],
                    basis,
                    constraints=constraints,
                    registered=True,
                )
                self.assertEqual(
                    quality["quality_receipt_ref"], quality["output_refs"][0]
                )
                self.assertEqual(
                    self.storage.select(
                        "SELECT * FROM active_scope WHERE scope_id=?", [kind]
                    ),
                    [],
                )
                # Only Control selects; simulate a checked selection.
                self.model.db.execute(
                    "UPDATE scope_generation SET quality_receipt='q', "
                    "command_scope_receipt='c' WHERE scope_id=?",
                    (kind,),
                )
                self.model.db.execute(
                    "UPDATE scope SET active_generation=1 WHERE id=?", (kind,)
                )
                family = self.plan["parameters"]["capability"]
                method = {
                    "lexicons": "lexical-keys/1",
                    "morphology": "aid-grammar/1",
                    "proper-names": "proper-name-keys/1",
                }[kind]
                for language, key, count in checks:
                    hits = self.model.direct_query(
                        "exact-key",
                        requests=json.dumps(
                            [
                                {
                                    "scope_id": kind,
                                    "generation": 1,
                                    "basis": basis,
                                    "family": family,
                                    "language": language,
                                    "key": key,
                                    "method_version": method,
                                    "capability": family,
                                    "after_ordinal": -1,
                                    "limit": 10,
                                }
                            ]
                        ),
                    )
                    self.assertEqual(len(hits), 1)
                    hit = hits[0]
                    start = hit["byte_start"]
                    body = self.storage.read_blob(hit["object_key"])
                    row = json.loads(body[start : start + hit["byte_length"]])
                    articles = [
                        article
                        for column in row["sources"].values()
                        for article in column["articles"]
                        if key in article["keys"]
                    ]
                    self.assertEqual(
                        len({entry["entry_id"] for entry in articles}), count
                    )
                    self.assertNotIn("RESTRICTED", repr(articles))
                    self.assertEqual(
                        hashlib.sha256(
                            body[start : start + hit["byte_length"]]
                        ).hexdigest(),
                        hit["sha256"],
                    )
                self.model.db.row_factory = schema.sqlite3.Row
                self.assertEqual(
                    {
                        r["id"]
                        for r in self.storage.select(
                            "SELECT id FROM active_component WHERE source_id=?", [kind]
                        )
                    },
                    {f"{kind}-v{i + 1}" for i in range(len(sources))},
                )
                self.assertTrue(
                    self.storage.select(
                        "SELECT id FROM active_object WHERE scope_id=?", [kind]
                    )
                )
                self.model.db.execute(
                    "UPDATE source_component SET withdrawn=1 WHERE id=?",
                    (kind + ("-v2" if len(sources) > 1 else "-v1"),),
                )
                self.assertEqual(
                    self.storage.select(
                        "SELECT id FROM active_object WHERE scope_id=?", [kind]
                    ),
                    [],
                )

    def test_adding_lexical_column_reuses_unaffected_shards_and_aliases(self):
        hebrew = step_entries("tbesh", lex.HEBREW.encode(), commit=lex.COMMIT)
        greek = step_entries("tbesg", lex.GREEK.encode(), commit=lex.COMMIT)
        future = step_entries("tflsj-0-5624", lsj.BASE.encode(), commit=lsj.COMMIT)
        source = ScopeInput(
            "lexicons",
            1,
            "h",
            "h-revision",
            "aid-lexicons/1",
            "aid-amalgam/1",
            "a" * 64,
            None,
        )
        prior = merge_aid_rows(
            (),
            [
                ("h", "h-revision", "hebrew", hebrew),
                ("g", "g-revision", "greek", greek),
            ],
            "lexicon_entry",
        )
        old = aid_candidate(source, prior, "lexicon_entry", ["h", "g"])
        revised = merge_aid_rows(
            prior, [("f", "f-revision", "greek", future)], "lexicon_entry"
        )
        new = aid_candidate(source, revised, "lexicon_entry", ["h", "g", "f"])
        old_hebrew = {
            r["object_id"] for r in old.rows("exact_key") if r["language"] == "hebrew"
        }
        new_hebrew = {
            r["object_id"] for r in new.rows("exact_key") if r["language"] == "hebrew"
        }
        self.assertEqual(old_hebrew, new_hebrew)
        row = next(r for r in revised if r["key"] == "G0001")
        self.assertEqual(set(row["sources"]), {"g", "f"})
        hits = [r for r in new.rows("exact_key") if r["key"] in ("G0001", "Ἀλφα")]
        self.assertEqual(len(hits), 2)
        self.assertEqual(
            {(r["object_id"], r["byte_start"]) for r in hits},
            {(hits[0]["object_id"], hits[0]["byte_start"])},
        )
