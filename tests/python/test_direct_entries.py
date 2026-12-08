"""Use existing source-shaped aid and statement fixtures on the direct schema."""

from dataclasses import replace
import unittest

from css_preparation.executor.scope_candidate import stage_candidate, verify_candidate
from css_preparation.prepare.direct import ScopeInput
from css_preparation.prepare.direct_entries import (
    package_candidate,
    statement_candidate,
)
from css_preparation.prepare.records import RecordError
from test_character_statement import FILE
from test_scope_candidate import Storage
import test_active_scope_schema as schema


class DirectEntriesTest(unittest.TestCase):
    def setUp(self):
        fixture = schema.ActiveScopeSchemaTests()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        self.storage = Storage(fixture.db)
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
