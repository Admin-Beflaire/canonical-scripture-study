"""Synthetic passage-lookup schema, guard and release-summary checks (P13a)."""

import json
import sqlite3
import unittest
from pathlib import Path

from preparation_fixture import database, source_tree

PAYLOAD = "a" * 64
RANGE_OF_LENGTH_ZERO = json.dumps(
    [
        {
            "segment_ordinal": 0,
            "artifact_id": "a",
            "byte_offset": 0,
            "byte_length": 0,
            "sha256": "b" * 64,
        }
    ]
)
EXTENT = {
    "source_revision_id": "source",
    "book_id": "Ps",
    "reader_order_range": [10, 20],
}


class PassageLookupContractsTests(unittest.TestCase):
    def setUp(self):
        self.db = database()
        self.addCleanup(self.db.close)
        source_tree(self.db, "source")
        self.db.executemany(
            "INSERT INTO prepared_outputs VALUES (?, ?, '[\"source\"]', 'fixture/1', '{}', ?, '{}')",
            [
                ("text", "native_text", "{}"),
                ("lookup", "passage_lookup", json.dumps(EXTENT)),
            ],
        )
        self.db.execute("INSERT INTO text_payloads VALUES (?, 'TitleBody')", (PAYLOAD,))
        self.db.executemany(
            """INSERT INTO native_spans VALUES
            (?, 'text', 'source', NULL, ?, ?, ?, 'native/1', ?, '{}', ?, '[]', 'preserved')""",
            [
                (
                    "verse",
                    "verse",
                    "Ps.11.1",
                    0,
                    '[{"unit_id":"Ps.11.1","start":0,"end":9}]',
                    PAYLOAD,
                ),
                (
                    "title",
                    "superscription",
                    "Ps.11.1 title",
                    1,
                    '[{"unit_id":"Ps.11.1","start":0,"end":5}]',
                    PAYLOAD,
                ),
                (
                    "body",
                    "verse_part",
                    "Ps.11.1 text",
                    2,
                    '[{"unit_id":"Ps.11.1","start":5,"end":9}]',
                    PAYLOAD,
                ),
            ],
        )

    def row(self, **changes):
        row = {
            "output_id": "lookup",
            "source_revision_id": "source",
            "reader_scheme_version": "nrsva/1",
            "reader_order": 10,
            "role": "numbered_text",
            "ordinal": 0,
            "reader_ref": "Ps.11.1",
            "native_ref": "Ps.11.1",
            "span_id": "verse",
            "mapped_span_id": "verse",
            "status": "exact",
            "gap_reason": None,
            "basis_json": "{}",
            "part_start": None,
            "part_end": None,
            "text_content_id": PAYLOAD,
            "text_ranges_json": None,
            "notes_state": "empty",
            "notes_output_id": None,
            "units_json": "[]",
        }
        row.update(changes)
        names = ", ".join(row)
        self.db.execute(
            f"INSERT INTO passage_lookup ({names}) VALUES ({', '.join('?' * len(row))})",
            tuple(row.values()),
        )

    def test_rows_keep_whole_verse_and_mapped_part_and_reject_invalid_shapes(self):
        # Psalm 11: heading and numbered text share one native verse; each row keys the whole verse.
        self.row(
            role="superscription",
            mapped_span_id="title",
            part_start=0,
            part_end=5,
            status="partial",
        )
        self.row(
            ordinal=1, mapped_span_id="body", part_start=5, part_end=9, status="partial"
        )
        self.row(
            reader_order=11,
            reader_ref="Ps.11.2",
            native_ref=None,
            span_id=None,
            mapped_span_id=None,
            status="missing",
            gap_reason="no native counterpart",
            text_content_id=None,
            notes_state=None,
        )
        # A whole-verse mapping may carry its own span key, as a renumbering does.
        self.row(reader_order=17, mapped_span_id="body")
        for invalid in (
            {
                "reader_order": 12,
                "status": "missing",
                "gap_reason": "x",
            },  # gap with native fields
            {
                "reader_order": 13,
                "notes_state": "present",
            },  # present notes without their output
            {"reader_order": 21},  # outside the output's reader-order range
            {
                "reader_order": 14,
                "role": "superscription",
            },  # heading must map to a heading span
            {
                "reader_order": 15,
                "part_start": 5,
                "part_end": 9,
            },  # a part must name its own span
            {
                "reader_order": 16,
                "text_content_id": None,
                "text_ranges_json": RANGE_OF_LENGTH_ZERO,
            },  # text location other than the verse span's, and an empty range
        ):
            with (
                self.subTest(invalid=invalid),
                self.assertRaises(sqlite3.DatabaseError),
            ):
                self.row(**invalid)
        with self.assertRaises(sqlite3.DatabaseError):
            self.db.execute("UPDATE passage_lookup SET units_json = '[]'")

    def test_a_gap_may_carry_the_notes_of_a_verse_that_has_alternate_wording_only(self):
        self.db.execute(
            """INSERT INTO native_spans VALUES
            ('gap', 'text', 'source', NULL, 'verse', 'Ps.11.9', 3, 'native/1',
             '[{"unit_id":"Ps.11.9","start":0,"end":0}]', '{}', NULL, '[]', 'gap')"""
        )
        carrying = {
            "status": "missing",
            "gap_reason": "no base wording",
            "native_ref": "Ps.11.9",
            "span_id": "gap",
            "mapped_span_id": None,
            "text_content_id": None,
            "notes_state": "present",
            "notes_output_id": "text",
        }
        self.row(**carrying)
        for changed in (
            {"mapped_span_id": "verse"},  # a gap maps nothing
            {
                "notes_state": "empty",
                "notes_output_id": None,
            },  # it names the verse for its notes
            {
                "notes_state": None,
                "notes_output_id": None,
            },  # a named verse's notes are present, not unknown
            {"native_ref": None},  # the verse is named whole or not at all
            {"span_id": "verse", "text_content_id": PAYLOAD},  # a gap holds no wording
        ):
            with (
                self.subTest(changed=changed),
                self.assertRaises(sqlite3.DatabaseError),
            ):
                self.row(reader_order=12, **{**carrying, **changed})

    def test_cleanup_dependency_query_runs_with_d1_compound_select_limit(self):
        # Exercise the actual Control query, not a copy, under D1's SQL limit.
        path = (
            Path(__file__).resolve().parents[2]
            / "services/maintenance/control/src/cleanup.ts"
        )
        source = path.read_text(encoding="utf-8")
        query = source.split("const OUTPUT_REFERENCED = `", 1)[1].split("`", 1)[0]
        self.db.setlimit(sqlite3.SQLITE_LIMIT_COMPOUND_SELECT, 5)
        self.row()
        self.assertIsNone(self.db.execute(query, ("lookup",)).fetchone())
        self.assertIsNotNone(self.db.execute(query, ("text",)).fetchone())

    def test_cleanup_foreign_key_checks_use_child_indexes(self):
        for table, key, indexes in (
            (
                "native_spans",
                "id",
                ("passage_lookup_span", "passage_lookup_mapped_span"),
            ),
            ("prepared_outputs", "id", ("passage_lookup_notes_output",)),
            ("text_payloads", "content_id", ("passage_lookup_payload",)),
        ):
            details = [
                row[3]
                for row in self.db.execute(
                    f"EXPLAIN QUERY PLAN DELETE FROM {table} WHERE {key} = ?", ("key",)
                )
            ]
            for index in indexes:
                with self.subTest(index=index):
                    self.assertTrue(
                        any(
                            "SEARCH" in detail and index in detail for detail in details
                        ),
                        details,
                    )

    def test_selection_summarises_lookup_outputs_and_protects_their_rows(self):
        self.row()
        self.db.execute(
            "INSERT INTO releases VALUES ('r1', 'm', 'r', ?, 'c', 'q', 's')",
            (
                json.dumps(
                    {"evidence_records": "1", "reader_scheme_version": "nrsva/1"}
                ),
            ),
        )
        self.db.executemany(
            "INSERT INTO release_outputs VALUES ('r1', ?)", [("text",), ("lookup",)]
        )
        self.db.execute("UPDATE release_selection SET current_release_id = 'r1'")
        summary = self.db.execute(
            "SELECT source_revision_id, outputs_json FROM release_index_summary WHERE capability = 'passage_lookup'"
        ).fetchall()
        self.assertEqual(
            [tuple(row) for row in summary],
            [("source", '[{"id":"lookup","first":10,"last":20}]')],
        )
        with self.assertRaises(sqlite3.DatabaseError):
            self.db.execute("DELETE FROM passage_lookup WHERE output_id = 'lookup'")
        self.db.execute(
            "INSERT INTO releases VALUES ('r2', 'm', 'r', ?, 'c', 'q', 's')",
            (
                json.dumps(
                    {"evidence_records": "1", "reader_scheme_version": "nrsva/2"}
                ),
            ),
        )
        with self.assertRaises(sqlite3.DatabaseError):
            self.db.execute("INSERT INTO release_outputs VALUES ('r2', 'lookup')")


if __name__ == "__main__":
    unittest.main()
