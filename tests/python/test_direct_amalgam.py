"""Direct production-builder fixture: source-row pointers and attributed readings."""

import json
import unittest

from css_preparation.adapters.lxx_editions.direct import METHOD, edition_candidate
from css_preparation.executor.scope_candidate import stage_candidate, verify_candidate
from css_preparation.prepare.direct import ScopeInput
from css_shared.direct_positions import decode_positions
import lxx_edition_fixture as fixture
import test_active_scope_schema as schema
from test_scope_candidate import Storage


def readings_at(candidate, native, pages):
    for row in pages:
        for order, ordinal, row_index, reading_index, _ in decode_positions(
            row["positions"], row["hit_count"]
        ):
            record = native[ordinal]
            data = candidate.blobs[record["object_id"]]
            start = record["byte_start"]
            lines = data[start : start + record["byte_length"]].splitlines()
            assert reading_index == 0
            yield order, json.loads(lines[row_index])["readings"]


class DirectAmalgamTest(unittest.TestCase):
    def test_common_source_rows_preserve_witness_and_editorial_evidence(self):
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
        words = [row for row in keys if row["family"] == "word"]
        self.assertTrue(all("qualifier_kind" not in row for row in keys))
        self.assertEqual({row["method_version"] for row in keys}, {"source-rows/2"})
        self.assertEqual(sum(row["hit_count"] for row in words), 7)
        self.assertEqual(
            sum(row["hit_count"] for row in words if row["key"] == "λογοσ"), 2
        )
        native = {
            row["reference_ordinal"]: row
            for row in candidate.rows("passage")
            if row["scheme"] == source.coordinate and row["role"] == "word_lines"
        }
        source_rows = sorted(readings_at(candidate, native, words))
        self.assertEqual([order for order, _ in source_rows], list(range(7)))
        readings = [item for _, row in source_rows for item in row]
        self.assertEqual(
            sum(item["stream_key"] == fixture.BASE for item in readings), 4
        )
        lagarde = [item for item in readings if item["stream_key"] == fixture.LAGARDE]
        self.assertEqual([item["native_order"] for item in lagarde], [2, 1])
        self.assertTrue(all(item["native_ref"] == "2Kgdms.11.8" for item in lagarde))
        witness = [item for item in readings if item["stream_key"] == fixture.WITNESS]
        self.assertEqual({item["grade"] for item in witness}, {"Gold", "Silver"})
        self.assertEqual([item["native_order"] for item in witness], [2, 1])
        self.assertTrue(any(item.get("kaige") for item in witness))
        shifted = [
            row
            for row in candidate.rows("passage")
            if row["reference_key"] == "2Sam.11.4" and row["role"] == "word_lines"
        ]
        self.assertEqual(
            shifted[0]["native_ref_json"]["segments"][0]["unit_id"], fixture.UNITS[2]
        )
        partial = next(
            row
            for row in candidate.rows("passage")
            if row["reference_key"] == "2Sam.11.5" and row["role"] == "word_lines"
        )
        self.assertEqual(partial["mapping_state"], "partial")
        segment = partial["mapped_ref_json"]["segments"][0]
        self.assertEqual(segment["unit_id"], fixture.UNITS[1])
        self.assertGreater(segment["start"], 0)
        self.assertEqual(segment["end"] - segment["start"], len("λόγος"))
        self.assertEqual(partial["object_id"], native[1]["object_id"])
        for ref, numbered_state in (
            ("2Sam.11.5", "available"),
            ("2Sam.11.6", "unresolved"),
        ):
            rows = [
                row
                for row in candidate.rows("passage")
                if row["scheme"] == "nrsva/1" and row["reference_key"] == ref
            ]
            self.assertEqual(len(rows), 4)
            self.assertEqual(len({(row["role"], row["piece"]) for row in rows}), 4)
            numbered = next(row for row in rows if row["role"] == "word_lines")
            title = next(row for row in rows if row["role"] == "superscription")
            self.assertEqual(numbered["coverage_state"], numbered_state)
            self.assertEqual(title["coverage_state"], "available")
            self.assertNotEqual(numbered["piece"], title["piece"])
