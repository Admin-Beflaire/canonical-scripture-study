"""Direct production-builder fixture: actual reading pointers, not alignment counts."""

import json
import unittest

from css_preparation.adapters.lxx_editions.direct import METHOD, edition_candidate
from css_preparation.executor.scope_candidate import stage_candidate, verify_candidate
from css_preparation.prepare.direct import ScopeInput
from css_shared.direct_positions import decode_positions
import lxx_edition_fixture as fixture
import test_active_scope_schema as schema
from test_scope_candidate import Storage


class DirectAmalgamTest(unittest.TestCase):
    def test_variant_native_order_and_editorial_count_are_separate(self):
        model = schema.ActiveScopeSchemaTests()
        model.setUp()
        self.addCleanup(model.doCleanups)
        storage = Storage(model.db)
        source = ScopeInput(
            "text",
            1,
            "text-v1",
            schema.REVISION,
            fixture.COORDINATES,
            METHOD,
            "b" * 64,
            None,
        )
        candidate = edition_candidate(
            source, fixture.direct_book_tsv(), "2Sam", fixture.BASE
        )
        stage_candidate(candidate, storage, lambda: None)
        verify_candidate(candidate, storage)
        keys = candidate.rows("exact_key")
        base = [
            row
            for row in keys
            if row["family"] == "word" and row["qualifier_kind"] == "base"
        ]
        self.assertEqual(sum(row["hit_count"] for row in base), 4)
        lagarde = [
            row
            for row in keys
            if row["family"] == "word" and row["qualifier_id"] == fixture.LAGARDE
        ]
        self.assertEqual(sum(row["hit_count"] for row in lagarde), 2)
        native = {
            row["reference_ordinal"]: row
            for row in candidate.rows("passage")
            if row["scheme"] == source.coordinate and row["role"] == "word_lines"
        }
        for row in lagarde:
            for word_order, ordinal, row_index, reading_index, _ in decode_positions(
                row["positions"], row["hit_count"]
            ):
                record = native[ordinal]
                data = candidate.blobs[record["object_id"]]
                start = record["byte_start"]
                lines = data[start : start + record["byte_length"]].splitlines()
                reading = json.loads(lines[row_index])["readings"][reading_index]
                self.assertEqual(reading["stream_key"], fixture.LAGARDE)
                self.assertEqual(reading["native_order"], word_order + 1)
                self.assertEqual(reading["native_ref"], "2Kgdms.11.8")
        witness = [
            row
            for row in keys
            if row["qualifier_kind"] == "witness" and row["family"] == "word"
        ]
        self.assertEqual(sum(row["hit_count"] for row in witness), 2)
        readings = []
        for row in witness:
            for order, ordinal, row_index, reading_index, _ in decode_positions(
                row["positions"], row["hit_count"]
            ):
                record = native[ordinal]
                data = candidate.blobs[record["object_id"]]
                start = record["byte_start"]
                lines = data[start : start + record["byte_length"]].splitlines()
                item = json.loads(lines[row_index])["readings"][reading_index]
                self.assertEqual(item["native_order"], order + 1)
                readings.append(item)
        self.assertEqual({item["grade"] for item in readings}, {"Gold", "Silver"})
        self.assertTrue(any(item.get("kaige") for item in readings))
        shifted = [
            row
            for row in candidate.rows("passage")
            if row["reference_key"] == "2Sam.11.4" and row["role"] == "word_lines"
        ]
        self.assertEqual(
            shifted[0]["native_ref_json"]["segments"][0]["unit_id"], fixture.UNITS[2]
        )
