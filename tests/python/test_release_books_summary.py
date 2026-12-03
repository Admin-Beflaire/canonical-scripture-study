"""The books each source holds per selected release (P14a, migration 0021)."""

import json
import unittest

from preparation_fixture import database, source_tree

VERSIONS = json.dumps({"evidence_records": "1", "reader_scheme_version": "nrsva/1"})


class ReleaseBooksSummaryTests(unittest.TestCase):
    def setUp(self):
        self.db = database()
        self.addCleanup(self.db.close)
        source_tree(self.db, "ot", "nt", "bare")

    def output(self, output_id, source, kind="native_text"):
        self.db.execute(
            "INSERT INTO prepared_outputs VALUES (?, ?, ?, 'fixture/1', '{}', '{}', '{}')",
            (output_id, kind, json.dumps([source])),
        )

    def text(self, output_id, source, units):
        self.output(output_id, source)
        self.db.execute(
            "INSERT INTO coverage VALUES (?, ?, ?, 'source_context', 'available', 'm1', NULL, '[]', NULL)",
            (output_id, source, json.dumps({"unit_ids": units})),
        )

    def release(self, release_id, outputs):
        self.db.execute(
            "INSERT INTO releases VALUES (?, 'm', 'r', ?, 'c', 'q', 's')",
            (release_id, VERSIONS),
        )
        self.db.executemany(
            "INSERT INTO release_outputs VALUES (?, ?)",
            [(release_id, output_id) for output_id in outputs],
        )

    def books(self):
        return {
            (row["release_id"], row["source_revision_id"]): json.loads(
                row["outputs_json"]
            )
            for row in self.db.execute(
                "SELECT release_id, source_revision_id, outputs_json FROM release_index_summary WHERE capability = 'books'"
            )
        }

    def test_both_inputs_list_a_book_and_each_selected_release_keeps_its_own(self):
        # Native text: Psalms under its native code, and Job, which has no reader records at all.
        self.text("ot-psa", "ot", ["Psa.80.1", "Psa.80.2"])
        self.text("ot-job", "ot", ["Job.1.1"])
        self.output("ot-ranges", "ot", "reader_reference")
        self.db.execute(
            "INSERT INTO reader_reference_bases VALUES ('b', 'ot-ranges', 'ot', 'nrsva/1', 'native/1', ?, '{}')",
            (
                json.dumps(
                    {
                        "ranges": [
                            {
                                "book_id": "Ps",
                                "chapter": 80,
                                "first_verse": 1,
                                "last_verse": 2,
                            }
                        ]
                    }
                ),
            ),
        )
        # Malachi 4 is named only by an explicit reader link.
        self.output("ot-links", "ot", "reader_reference")
        self.db.execute(
            """INSERT INTO reader_reference_links VALUES
            ('l', 'ot-links', 'ot', 'nrsva/1', 'Mal.4.1', NULL, 'numbered_text', 0, 'missing', '{}', 'no native counterpart')"""
        )
        self.text("nt-heb", "nt", ["Heb.1.1"])
        self.text("nt-rev", "nt", ["Rev.1.1"])
        # Selected text that names no book still gets a list, an empty one.
        self.text("bare-text", "bare", [])
        self.release("old", ["ot-psa", "nt-heb"])
        self.release(
            "new",
            [
                "ot-psa",
                "ot-job",
                "ot-ranges",
                "ot-links",
                "nt-heb",
                "nt-rev",
                "bare-text",
            ],
        )
        self.release("unselected", ["nt-rev"])

        self.db.execute("UPDATE release_selection SET current_release_id = 'old'")
        self.db.execute(
            "UPDATE release_selection SET current_release_id = 'new', previous_release_id = 'old'"
        )

        self.assertEqual(
            self.books(),
            {
                ("new", "ot"): ["Job", "Mal", "Ps", "Psa"],
                ("new", "nt"): ["Heb", "Rev"],
                ("new", "bare"): [],
                ("old", "ot"): ["Psa"],
                ("old", "nt"): ["Heb"],
            },
        )


    def test_selection_skips_existing_families_and_builds_missing_ones(self):
        self.text("text", "ot", ["Gen.1.1"])
        self.output("index", "ot", "word_index")
        self.db.execute(
            "INSERT INTO coverage VALUES ('index', 'ot', '{}', 'form_exact', 'available', 'm1', NULL, '[]', NULL)"
        )
        self.db.execute(
            "INSERT INTO prepared_outputs VALUES ('lookup', 'passage_lookup', ?, 'fixture/1', '{}', ?, '{}')",
            (
                json.dumps(["ot"]),
                json.dumps(
                    {"source_revision_id": "ot", "reader_order_range": [1, 1]}
                ),
            ),
        )
        self.release("old", ["text", "index", "lookup"])
        self.release("new", ["text", "index", "lookup"])
        self.db.execute("UPDATE release_selection SET current_release_id = 'old'")
        self.assertEqual(
            self.db.execute(
                "SELECT COUNT(*) FROM release_index_summary WHERE release_id = 'old'"
            ).fetchone()[0],
            3,
        )
        # Fail if any trigger attempts to reinsert an existing summary: OR IGNORE
        # would otherwise hide the redundant work.
        self.db.executescript("""
            CREATE TRIGGER fail_duplicate_summary BEFORE INSERT ON release_index_summary
            WHEN EXISTS (
                SELECT 1 FROM release_index_summary
                WHERE release_id = NEW.release_id
                    AND source_revision_id = NEW.source_revision_id
                    AND capability = NEW.capability
            )
            BEGIN SELECT RAISE(ABORT, 'recomputed summary'); END;
        """)
        self.db.execute(
            "UPDATE release_selection SET current_release_id = 'new', previous_release_id = 'old'"
        )
        self.db.execute(
            "DELETE FROM release_index_summary WHERE release_id = 'new' AND capability = 'books'"
        )
        self.db.execute("UPDATE release_selection SET current_release_id = current_release_id")
        self.assertEqual(
            self.db.execute("SELECT COUNT(*) FROM release_index_summary").fetchone()[0],
            6,
        )


if __name__ == "__main__":
    unittest.main()
