"""Use existing source-shaped aid and statement fixtures on the direct schema."""

from dataclasses import replace
import json
import unittest

from css_preparation.adapters.language_aid_entries import step_entries
from css_preparation.executor.scope_candidate import stage_candidate, verify_candidate
from css_preparation.prepare.direct import ScopeInput
from css_preparation.prepare.direct_entries import (
    aid_candidate,
    aid_shard,
    package_candidate,
    statement_candidate,
)
from css_preparation.prepare.records import RecordError
from test_character_statement import FILE
from test_scope_candidate import Storage
import test_active_scope_schema as schema
import test_stepbible_lexicon as lex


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

    def test_aid_entries_have_exact_attributed_ranges(self):
        entries = step_entries("tbesh", lex.HEBREW.encode(), commit=lex.COMMIT)
        data = aid_shard(entries)
        candidate = aid_candidate(
            self.source, [("p000", data)], "lexicon_entry", "hebrew"
        )
        stage_candidate(candidate, self.storage, lambda: None)
        verify_candidate(candidate, self.storage)
        self.assertEqual(len(candidate.rows("passage")), len(entries))
        rows = candidate.rows("exact_key")
        self.assertEqual(
            {row["key"] for row in rows if row["key"] in {e.entry_id for e in entries}},
            {e.entry_id for e in entries},
        )
        for row in rows:
            start = row["byte_start"]
            value = json.loads(data[start : start + row["byte_length"]])
            self.assertIn(value["entry_id"], {entry.entry_id for entry in entries})
        self.assertEqual(self.storage.select("SELECT * FROM active_passage", []), [])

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
