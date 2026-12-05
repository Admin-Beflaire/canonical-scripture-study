"""Exercise isolated candidate SQL with synthetic data, never the live database."""

import json
from pathlib import Path
import sqlite3
import unittest

SCHEMA = Path(__file__).resolve().parents[2] / "schemas" / "direct-trial"
DIGEST = "a" * 64


class DirectTrialTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys = ON")
        self.db.executescript((SCHEMA / "0001_schema.sql").read_text(encoding="utf-8"))
        self.add_scope(1, "bible")
        self.add_scope(2, "literary")

    def add_scope(self, scope, kind):
        self.db.execute(
            """INSERT INTO source VALUES (?, ?, 'work', 'edition', 'representation',
            ?, '["grc"]', 'synthetic', '{}', '[]', 'fixture')""",
            (scope, f"source-{scope}", kind),
        )
        self.db.execute(
            "INSERT INTO scope(id, source_id, native_scope) VALUES (?, ?, 'Book')",
            (scope, scope),
        )

    def query(self, name, **params):
        statement = (SCHEMA / f"{name}.sql").read_text(encoding="utf-8")
        return self.db.execute(statement, params)

    def route(self, scope, generation):
        self.db.execute(
            "INSERT INTO book_route VALUES ('reader', 'Book', ?, ?)",
            (scope, generation),
        )

    def text_generation(self, generation, object_id):
        self.route(1, generation)
        self.db.execute(
            """INSERT INTO object(id, scope_id, r2_key, byte_count, digest,
            input_revision, adapter_version, header_length, header_digest)
            VALUES (?, 1, ?, 100, ?, ?, 'fixture', 4, ?)""",
            (object_id, f"chapter-{object_id}", DIGEST, f"rev-{generation}", DIGEST),
        )
        # The declared reader order differs from this target text's native order.
        for ref, reader_order, native_order in (("A", 1, 3), ("B", 2, 1), ("C", 3, 2)):
            self.db.execute(
                """INSERT INTO passage(scope_id, generation, scheme, reference_key,
                role, piece, reference_ordinal, native_order, native_identity,
                mapping_state, coverage_state, object_id, byte_start, byte_length,
                digest) VALUES (1, ?, 'reader', ?, 'word_lines', 0, ?, ?, ?,
                'reordered', 'available', ?, ?, 4, ?)""",
                (
                    generation,
                    ref,
                    reader_order,
                    native_order,
                    ref,
                    object_id,
                    4 * native_order,
                    DIGEST,
                ),
            )
        self.db.execute(
            """INSERT INTO exact_key(scope_id, generation, family, language, key,
            ordinal, kind, coverage_state, positions, hit_count)
            VALUES (1, ?, 'lemma', 'grc', 'key', 0, 'positions', 'available', ?, ?)""",
            (generation, bytes([generation]) * generation, generation),
        )

    def publish(self, scope, generation, expected=None):
        return self.query(
            "publish",
            scope_id=scope,
            generation=generation,
            revision=f"rev-{generation}",
            basis="{}",
            capabilities='["reference"]',
            expected_generation=expected,
            expected_revision=None if expected is None else f"rev-{expected}",
        ).rowcount

    def passages(self):
        return self.query(
            "passage",
            scheme="reader",
            book="Book",
            references=json.dumps(["A", "B", "C"]),
            source_id=1,
            include_notes=0,
        ).fetchall()

    def keys(self, page_size=10, after_ordinal=-1):
        return self.query(
            "exact-key",
            scope_id=1,
            source_id=None,
            native_scope=None,
            family="lemma",
            language="grc",
            key="key",
            after_scope=0 if after_ordinal == -1 else 1,
            after_ordinal=after_ordinal,
            page_size=page_size,
        ).fetchall()

    def structures(self):
        return self.query(
            "structure", scheme="reader", book="Book", reference="A", source_id=1
        ).fetchall()

    def catalogue(self):
        return {
            row["scope_id"]: row["availability"]
            for row in self.query("catalogue").fetchall()
        }

    def add_structure(self):
        self.route(2, 1)
        self.db.execute(
            """INSERT INTO literary_unit(scope_id, generation, unit_key,
            assertion_source, assertion_revision, native_identity, kind, level,
            basis_json, uncertainty) VALUES (2, 1, 'unit', 'fixture', 'v1', 'u1',
            'relationship', 'local', '{}', 'synthetic')"""
        )
        self.db.execute(
            """INSERT INTO passage(scope_id, generation, scheme, reference_key,
            role, unit_key, piece, mapping_state, coverage_state)
            VALUES (2, 1, 'reader', 'A', 'unit_link', 'unit', 0, 'exact', 'available')"""
        )
        for piece, first, last, label in (
            (0, "A", "C", "first"),
            (1, "A", "A", "second"),
            (2, "A", "unknown", "missing"),
        ):
            self.db.execute(
                """INSERT INTO passage(scope_id, generation, scheme, reference_key,
                role, unit_key, piece, mapping_state, coverage_state, target_scheme,
                target_book, target_start, target_end, participant_role)
                VALUES (2, 1, 'reader', 'A', 'unit_span', 'unit', ?, 'exact',
                'available', 'reader', 'Book', ?, ?, ?)""",
                (piece, first, last, label),
            )

    def test_generation_switch_is_guarded_and_staging_is_invisible(self):
        self.text_generation(1, 11)
        self.assertEqual(self.passages(), [])
        self.assertEqual(self.keys(), [])
        self.assertEqual(self.catalogue()[1], "not_loaded")
        self.assertEqual(self.publish(1, 1), 1)
        self.assertEqual(self.catalogue()[1], "available")
        self.assertEqual([row["object_id"] for row in self.passages()], [11, 11, 11])
        self.assertEqual(self.keys()[0]["scope_hit_count"], 1)

        self.text_generation(2, 12)
        self.assertEqual([row["object_id"] for row in self.passages()], [11, 11, 11])
        self.assertEqual(self.keys()[0]["scope_hit_count"], 1)
        self.assertEqual(self.publish(1, 2), 0)
        self.assertEqual(self.publish(1, 2, expected=1), 1)
        self.assertEqual([row["object_id"] for row in self.passages()], [12, 12, 12])
        self.assertEqual(self.keys()[0]["scope_hit_count"], 2)
        self.assertEqual(self.publish(1, 2, expected=1), 0)

    def test_counts_are_not_limited_to_a_page(self):
        self.text_generation(1, 11)
        self.db.execute(
            """INSERT INTO exact_key(scope_id, generation, family, language, key,
            ordinal, kind, coverage_state, positions, hit_count)
            VALUES (1, 1, 'lemma', 'grc', 'key', 1, 'positions', 'available', ?, 2)""",
            (b"ab",),
        )
        self.publish(1, 1)
        first = self.keys(page_size=1)
        self.assertEqual(len(first), 1)
        self.assertEqual(first[0]["scope_hit_count"], 3)
        second = self.keys(page_size=1, after_ordinal=0)
        # A continuation identifies the last scope as well as the page.
        self.assertEqual(len(second), 1)
        self.assertEqual(second[0]["ordinal"], 1)
        self.assertEqual(second[0]["scope_hit_count"], 3)

    def test_later_structure_uses_active_text_in_recorded_order(self):
        self.text_generation(1, 11)
        self.publish(1, 1)
        before = self.passages()
        keys = self.keys()
        self.add_structure()
        self.assertEqual(self.structures(), [])
        self.assertEqual(self.publish(2, 1), 1)
        self.assertEqual(self.passages(), before)
        self.assertEqual(self.keys(), keys)
        rows = self.structures()
        self.assertEqual(
            [
                (r["participant_role"], r["text_reference"], r["resolution"])
                for r in rows
            ],
            [
                ("first", "B", "available"),
                ("first", "C", "available"),
                ("first", "A", "available"),
                ("second", "A", "available"),
                ("missing", None, "missing_endpoint"),
            ],
        )
        self.text_generation(2, 12)
        self.assertEqual([r["object_id"] for r in self.structures()[:4]], [11] * 4)
        self.publish(1, 2, expected=1)
        self.assertEqual([r["object_id"] for r in self.structures()[:4]], [12] * 4)
        self.assertEqual(self.catalogue()[2], "available")

    def test_unpublished_or_withdrawn_scope_is_not_returned(self):
        self.text_generation(1, 11)
        self.publish(1, 1)
        self.add_structure()
        self.publish(2, 1)
        self.db.execute(
            "UPDATE scope SET availability = 'withdrawn', active_generation = NULL WHERE id = 1"
        )
        self.assertEqual(self.passages(), [])
        self.assertEqual(self.keys(), [])
        self.assertNotIn(1, self.catalogue())
        self.assertTrue(self.structures())
        self.assertTrue(
            all(r["resolution"] == "missing_scope" for r in self.structures())
        )
        self.assertEqual(self.publish(1, 2), 0)


if __name__ == "__main__":
    unittest.main()
