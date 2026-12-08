"""Adding independent structures cannot change a checked text generation."""

import hashlib
import unittest
from unittest.mock import patch

from css_preparation.executor.scope_candidate import stage_candidate, verify_candidate
from css_preparation.prepare.direct import ScopeInput
from css_preparation.prepare.direct_literary import (
    TargetSpan,
    literary_candidate,
    project_ranges,
)
import test_scope_candidate as candidate_fixture
import test_active_scope_schema as schema


class DirectLiteraryTest(unittest.TestCase):
    def test_late_units_keep_target_records_and_objects_unchanged(self):
        fixture = candidate_fixture.ScopeCandidateTests()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        storage = fixture.storage
        db = fixture.db
        stage_candidate(fixture.candidate, storage, lambda: None)
        db.execute(
            "INSERT INTO book_route (scope_id,generation,scheme,book_alias,coverage_state,dependency_id) VALUES ('text',1,'nrsva/1','Ps','available',?)",
            (schema.dependency("text-route"),),
        )
        db.execute(
            "UPDATE scope_generation SET quality_receipt='q',command_scope_receipt='c' WHERE scope_id='text'"
        )
        db.execute("UPDATE scope SET active_generation=1 WHERE id='text'")
        db.execute(
            "INSERT INTO source SELECT 'unit-source','unit-source',work_id,edition_id,representation_id,'literary',languages_json,native_scheme,attribution_json,textual_basis FROM source WHERE id='text'"
        )
        db.execute(
            "INSERT INTO scope(id,source_id,native_scope) VALUES ('units','unit-source','Ps')"
        )
        db.execute(
            "INSERT INTO source_component SELECT 'units-v1','unit-source',source_revision_id || '-units',component,origin,input_identity,attribution_json,terms_basis,notices_json,restrictions_json,admission_ref,retention_allowed,preparation_allowed,both_hosts_eligible,public_redistribution,visibility,withdrawn FROM source_component WHERE id='text-v1'"
        )
        source = ScopeInput(
            "units",
            1,
            "units-v1",
            schema.REVISION + "-units",
            schema.BASIS["coordinate_version"],
            "literary-direct/1",
            "c" * 64,
            None,
        )
        assertion = {
            "unit_key": "unit-a",
            "kind": "paragraph",
            "direction": "forward",
            "level": "paragraph",
            "basis": {"provider": "synthetic"},
            "uncertainty": "checked",
            "links": ["Ps.3.1"],
            "spans": [
                {
                    "scheme": "nrsva/1",
                    "book": "Ps",
                    "first": "Ps.3.1",
                    "last": "Ps.3.1",
                    "role": "member",
                    "basis": "fixture",
                }
            ],
        }
        before = storage.select("SELECT * FROM passage WHERE scope_id='text'", [])
        candidate = literary_candidate(source, [assertion], storage)
        stage_candidate(candidate, storage, lambda: None)
        verify_candidate(candidate, storage)
        self.assertEqual(
            before, storage.select("SELECT * FROM passage WHERE scope_id='text'", [])
        )
        self.assertEqual(len(candidate.rows("unit_text_range")), 1)
        self.assertEqual(storage.select("SELECT * FROM active_literary_unit", []), [])

        span = TargetSpan("nrsva/1", "Ps", "Ps.3.1", "Ps.3.1", "member", "fixture")
        original = storage.select(
            "SELECT p.*, o.object_key, o.byte_count, o.sha256 AS object_sha "
            "FROM passage p JOIN object o ON o.id = p.object_id "
            "WHERE p.role = 'word_lines'",
            [],
        )[0]
        start = original["byte_start"]
        data = storage.read_blob(original["object_key"])
        first = {
            **original,
            "reference_ordinal": span.ordinals()[0],
            "byte_length": 2,
            "sha256": hashlib.sha256(data[start : start + 2]).hexdigest(),
            "mapping_basis": "first correspondence",
        }
        second = {
            **first,
            "byte_start": start + 2,
            "sha256": hashlib.sha256(data[start + 2 : start + 4]).hexdigest(),
            "mapping_basis": "second correspondence",
        }
        repeated = {**first, "mapping_basis": "separate correspondence"}
        with patch(
            "css_preparation.prepare.direct_literary._target_rows",
            return_value=[first, second, repeated],
        ):
            ranges = project_ranges(storage, {"component_id": "text-v1"}, span)
        self.assertEqual(
            [row["mapping_basis"] for row in ranges],
            [
                "first correspondence",
                "second correspondence",
                "separate correspondence",
            ],
        )
