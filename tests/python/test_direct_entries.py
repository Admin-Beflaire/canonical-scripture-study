"""Use existing source-shaped aid and statement fixtures on the direct schema."""

from dataclasses import replace
from hashlib import sha256
import unittest

from css_preparation.adapters.direct_retained import RetainedScopeRecipe
from css_preparation.contracts import CANDIDATE_CONTRACT_VERSION

from css_preparation.executor.scope_candidate import stage_candidate, verify_candidate
from css_preparation.executor.scope_records import original_identity
from css_preparation.prepare.direct import ScopeInput
from css_preparation.prepare.direct_entries import (
    package_candidate,
    statement_candidate,
)
from css_preparation.prepare.records import RecordError
from test_character_statement import FILE, read
from test_scope_candidate import Storage
import test_active_scope_schema as schema


class DirectEntriesTest(unittest.TestCase):
    def setUp(self):
        fixture = schema.ActiveScopeSchemaTests()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        self.storage = Storage(fixture.db)
        self.fixture = fixture
        self.source = ScopeInput(
            "text",
            1,
            "text-v1",
            schema.REVISION,
            schema.BASIS["coordinate_version"],
            "direct-entry/1",
            "a" * 64,
            None,
        )

    def test_statement_and_package_are_independent_candidates(self):
        candidate = statement_candidate(self.source, FILE)
        self.assertTrue(candidate.rows("scope_statement")[0]["approval_ref"])
        stage_candidate(candidate, self.storage, lambda: None)
        verify_candidate(candidate, self.storage)
        package = {
            "subject": "synthetic",
            "entries": [
                {
                    "kind": "held",
                    "attribution": "fixture",
                    "target_scope_id": "text",
                    "target_dependency_id": "a" * 64,
                    "native_ref_json": schema.reference("text", "Ps.3.1"),
                }
            ],
        }
        with self.assertRaises(RecordError):
            package_candidate(
                replace(self.source, generation=2), package, lambda entry: False
            )
        result = package_candidate(
            replace(self.source, generation=2), package, lambda entry: True
        )
        stage_candidate(result, self.storage, lambda: None)
        verify_candidate(result, self.storage)
        self.assertEqual(len(result.rows("package_entry")), 1)

    def test_candidate_statement_refuses_missing_or_mismatched_approval(self):
        plan = read("collection/recipes/target/direct-character-statement.json")
        params = plan["parameters"]
        extent = plan["native_extent"]
        digest = sha256(FILE).hexdigest()
        pin = {
            "locator": f"originals/{params['source_revision']}/{digest}/original",
            "sha256": digest,
            "byte_count": len(FILE),
        }
        self.fixture.add_scope(
            "statement",
            "statement",
            native_scope=extent["component"],
            source_revision_id=params["source_revision"],
            component=params["component"],
            input_identity=original_identity(**pin),
        )
        self.storage.put_blob(pin["locator"], FILE)
        recipe = RetainedScopeRecipe.from_recipe(plan)
        job = {
            **plan["units"][0],
            "contract_version": CANDIDATE_CONTRACT_VERSION,
            "input_refs": plan["task_inputs"],
            "constraints": {
                "scope_id": "statement",
                "generation": 1,
                "expected_scope_basis": None,
                "original": pin,
            },
        }
        for decisions in (
            [],
            [
                {
                    "kind": "statement",
                    "name": "God's Character",
                    "version": "0.1",
                    "ref": "fixture-approval",
                }
            ],
        ):
            with self.subTest(decisions=decisions):
                job["constraints"]["decision_refs"] = decisions
                with self.assertRaisesRegex(RecordError, "exact approval"):
                    recipe.run_scope(job, self.storage, "fixture", lambda: None)
        self.assertEqual(
            self.storage.select(
                "SELECT generation FROM scope_generation WHERE scope_id = ?",
                ["statement"],
            ),
            [],
        )
