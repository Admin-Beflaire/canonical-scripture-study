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
from css_preparation.prepare.direct_entries import aid_candidate, aid_shard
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
from test_tipnr import SYNTHETIC as NAMES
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
            attribution_json="{}",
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
        self, unit, dependencies=(), candidate=None, *, constraints=None, registered=False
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
        self.assertEqual(result["state"], "succeeded", result["diagnostics"])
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

    def test_selective_operations_do_not_reparse_the_original(self):
        self.setup_hebrew()
        self.check_recipe()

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
        pin = {
            "source_revision": "synthetic-lexicon",
            "component": "tbesg",
            "aid_component": "tbesg",
            "commit": lex.COMMIT,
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
                "lexicon_inputs": [pin],
            },
            "2Sa",
        )
        self.model.add_scope(
            "lexicon",
            "aid",
            source_revision_id=pin["source_revision"],
            component=pin["component"],
            input_identity=original_identity(pin["locator"], digest, len(lexical)),
        )
        self.storage.put_blob(pin["locator"], lexical)
        self.check_recipe()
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
                    "source_revision_id": pin["source_revision"],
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
                pin["source_revision"],
                "synthetic-aid/1",
                "direct-entry/1",
                digest,
                None,
            ),
            [("p000", aid_shard(entries))],
            "lexicon_entry",
            "greek",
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

    def test_representative_direct_recipes_are_registered(self):
        for name in (
            "direct-stepbible-tahot-gen",
            "direct-stepbible-tagnt-mat",
            "direct-stepbible-lxx-2sa",
            "direct-stepbible-tahot-gen-correction",
            "direct-language-aids-tbesg",
        ):
            self.assertIsNotNone(RECIPES[name + "/1"].run_scope)

    def test_all_retained_language_aids_through_registered_recipes(self):
        self.setup_hebrew()
        # Existing source-shaped fixtures, including both parts of TFLSJ and
        # both OSHB sources. Extend the names fixture with an H-tagged form.
        names = NAMES + (
            "$========== PERSON(s)\n"
            "Name@Gen.1.1=H1234G\\tHebrew name\n"
            "– Named\\tName@Gen.1.1\\tH1234G«H1234=אב\\tName\\tGen.1.1\n"
        ).encode()
        # Keep the BDB articles in their own lexical namespaces.
        articles = bdb.BDB.replace(
            "</lexicon>",
            '<part id="aram" xml:lang="arc"><section id="s2">'
            '<entry id="c"><w>אב</w><def>Aramaic article</def></entry>'
            "</section></part></lexicon>",
        )
        cases = (
            ("tbesh", lex.HEBREW.encode(), "hebrew", "H0001", 2),
            ("tbesg", lex.GREEK.encode(), "greek", "G0001", 2),
            ("tflsj-0-5624", lsj.BASE.encode(), "greek", "ἀγάπη", 1),
            ("tflsj-extra", lsj.EXTRA.encode(), "greek", "G6202", 2),
            ("bdb", articles.encode(), "aramaic", "c", 1),
            ("bdb-index", bdb.INDEX.encode(), "hebrew", "H0001", 2),
            ("tehmc", morph.HEBREW.encode(), "hebrew", "HVqp3ms", 1),
            ("tegmc", morph.GREEK.encode(), "greek", "N:ADV--L", 2),
            ("tipnr", names, "hebrew", "H1234G", 1),
        )
        directory = Path(__file__).resolve().parents[2] / "collection/recipes/target"
        for name, original, language, key, count in cases:
            with self.subTest(component=name):
                self.plan = json.loads(
                    (directory / f"direct-language-aids-{name}.json").read_text(
                        encoding="utf-8"
                    )
                )
                params = self.plan["parameters"]
                revision = params["source_revision"]
                digest = hashlib.sha256(original).hexdigest()
                locator = f"originals/{revision}/{digest}/original"
                scope = f"aid-{name}"
                pin = {
                    "locator": locator,
                    "sha256": digest,
                    "byte_count": len(original),
                }
                self.model.add_scope(
                    scope,
                    "aid",
                    native_scope=revision,
                    source_revision_id=revision,
                    component=params["component"],
                    input_identity=original_identity(**pin),
                )
                self.storage.put_blob(locator, original)
                constraints = {"scope_id": scope, "original": pin}
                prepared = self.execute(
                    "prepare", constraints=constraints, registered=True
                )["output_refs"][0]
                receipt = json.loads(self.storage.receipt_store().load(prepared))
                basis = receipt["payload"]["candidate_basis"]
                quality = self.execute(
                    "quality", [prepared], basis, constraints=constraints, registered=True
                )
                self.assertEqual(quality["quality_receipt_ref"], quality["output_refs"][0])
                hits = self.storage.select(
                    "SELECT k.byte_start,k.byte_length,o.object_key "
                    "FROM exact_key k JOIN object o ON o.id=k.object_id "
                    "WHERE k.scope_id=? AND k.language=? AND k.key=?",
                    [scope, language, key],
                )
                self.assertEqual(len(hits), count)
                entries = []
                for hit in hits:
                    start = hit["byte_start"]
                    body = self.storage.read_blob(hit["object_key"])
                    entries.append(json.loads(body[start : start + hit["byte_length"]]))
                self.assertEqual(len({entry["entry_id"] for entry in entries}), count)
                if name == "tbesh":
                    self.assertNotIn("RESTRICTED", repr(entries))
                if name == "bdb-index":
                    self.assertTrue(any(
                        ["a", "1", "a", "1"] in entry["lookup"]["references"]
                        for entry in entries
                    ))
                if name == "tipnr":
                    greek = self.storage.select(
                        "SELECT key FROM exact_key WHERE scope_id=? AND language='greek' "
                        "AND key='G1234G'",
                        [scope],
                    )
                    self.assertEqual(greek, [{"key": "G1234G"}])
                self.assertEqual(
                    self.storage.select("SELECT * FROM active_scope WHERE scope_id=?", [scope]),
                    [],
                )
