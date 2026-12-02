"""The passage lookup fill (P13b), built with the real STEPBible parser from synthetic lines."""

import unittest

from css_preparation.adapters.stepbible.prepare import (
    book_verses,
    read_component,
    unit_evidence,
)
from css_preparation.adapters.stepbible.reader_references import (
    prepare_reader_reference_unit,
)
from css_preparation.prepare.evidence import OutputBasis
from css_preparation.prepare.passage_lookup import build_lookup_output
from css_preparation.prepare.reader_references import chapter_anchors, reader_catalogue
from css_preparation.prepare.records import (
    RecordError,
    RecordSet,
    decoded,
    scoped_query,
)
from css_preparation.validate.saved import CandidateInventory
from css_preparation.validate.semantic import check_saved_semantics
from preparation_fixture import database, save
import stepbible_fixture as fixture
from stepbible_fixture import component, row

LINES = [
    # Psalm 3: the superscription is native 3:1; reader 3:1 is native 3:2.
    row("Psa.3.0(3.1)#01=L", "עַ"),
    row("Psa.3.1(3.2)#01=L", "בַ"),
    # Psalm 11: superscription and numbered text share native 11:1; 11:2 carries a note.
    row("Psa.11.0(11.1)#01=L", "גַ"),
    row("Psa.11.1#02=L", "דַ"),
    row("Psa.11.2#01=Q(K)", "הַ", "ha", "he", "{H3333}", "HVqp3ms", "", "K= הַה"),
    # Psalm 13: a reader verse without base wording is a gap.
    row("Psa.13.1#01=L", ""),
    # Psalm 51: the superscription spans native 51:1-2 (composite); 51:1 is native 51:3.
    row("Psa.51.0(51.1)#01=L", "זַ"),
    row("Psa.51.0(51.2)#01=L", "חַ"),
    row("Psa.51.1(51.3)#01=L", "טַ"),
]
NATIVE = [
    "Psa.3.1",
    "Psa.3.2",
    "Psa.11.1",
    "Psa.11.2",
    "Psa.13.1",
    "Psa.51.1",
    "Psa.51.2",
    "Psa.51.3",
]


def _basis(saved: dict) -> OutputBasis:
    return OutputBasis(
        saved["kind"],
        tuple(saved["input_revisions_json"]),
        saved["method_version"],
        saved["parameters_json"],
        saved["native_extent_json"],
        tuple(saved["validation_basis_json"]["dependencies"]),
    )


class PassageLookupFillTest(unittest.TestCase):
    def test_rows_follow_checked_mappings_save_and_pass_the_rebuild_check(self):
        source, data = component(lines=LINES)
        verses = book_verses(read_component(data, source), source, "Psa")
        text = unit_evidence(verses, source, "Psa", NATIVE).records
        readers = prepare_reader_reference_unit(data, source, "Psa", NATIVE)
        chapters = chapter_anchors(reader_catalogue("Psa")[1])
        anchors = [anchor for chapter in chapters[2:51] for anchor in chapter]
        lookup = build_lookup_output(text, readers, anchors, "Psa")

        rows = {
            (r["reader_ref"], r["role"], r["ordinal"]): r
            for r in lookup.rows("passage_lookup")
        }
        verse = {
            s["segments_json"][0]["unit_id"]: s["id"]
            for s in text.rows("native_span")
            if s["kind"] == "verse"
        }
        # (native verse, part of it?) per row; Psalm 11's two rows split one verse.
        cases = {
            ("Ps.3.1", "superscription", 0): ("Psa.3.1", False),
            ("Ps.3.1", "numbered_text", 0): ("Psa.3.2", False),
            ("Ps.11.1", "superscription", 0): ("Psa.11.1", True),
            ("Ps.11.1", "numbered_text", 0): ("Psa.11.1", True),
            ("Ps.11.2", "numbered_text", 0): ("Psa.11.2", False),
            ("Ps.51.1", "superscription", 0): ("Psa.51.1", False),
            ("Ps.51.1", "superscription", 1): ("Psa.51.2", False),
            ("Ps.51.1", "numbered_text", 0): ("Psa.51.3", False),
        }
        self.assertEqual(set(rows), {*cases, ("Ps.13.1", "numbered_text", 0)})
        for key, (native, part) in cases.items():
            with self.subTest(row=key):
                found = rows[key]
                self.assertEqual(found["native_ref"], native)
                self.assertEqual(found["span_id"], verse[native])
                self.assertEqual(found["part_start"] is not None, part)
        title, body = (
            rows[("Ps.11.1", "superscription", 0)],
            rows[("Ps.11.1", "numbered_text", 0)],
        )
        self.assertEqual(title["part_start"], 0)
        self.assertLessEqual(title["part_end"], body["part_start"])
        self.assertEqual(rows[("Ps.51.1", "superscription", 1)]["status"], "composite")
        self.assertEqual(
            rows[("Ps.11.2", "numbered_text", 0)]["basis_json"]["mapping_kind"],
            "baseline",
        )
        self.assertEqual(
            rows[("Ps.11.2", "numbered_text", 0)]["notes_state"], "present"
        )
        self.assertEqual(rows[("Ps.13.1", "numbered_text", 0)]["status"], "missing")

        db = database()
        self.addCleanup(db.close)
        for records in (text, readers, lookup):
            save(records, db)
        self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])
        [output] = lookup.rows("prepared_output")
        self.assertEqual(
            sorted(output["parameters_json"]["relies_on"]),
            sorted({*text.output_ids(), *readers.output_ids()}),
        )

        # The rebuild holds the lookup and the outputs its rows rely on.
        expected = RecordSet().merge(text).merge(readers).merge(lookup)

        def check():
            return check_saved_semantics(
                {
                    "input_refs": [
                        {"kind": "source_revision", "id": source.revision_id}
                    ],
                    "native_extent": {
                        "coordinate_version": "nrsva/1",
                        "unit_ids": anchors,
                    },
                    "required_capabilities": ["passage_lookup"],
                },
                CandidateInventory(added=(_basis(output),)),
                read_rows=lambda kind, ids: decoded(
                    db.execute(*scoped_query(kind, ids)).fetchall()
                ),
                read_blob={
                    r["registered_locator"]: expected.blobs[r["id"]]
                    for r in expected.rows("artifact")
                }.__getitem__,
                read_source=lambda _: None,
                rebuild=lambda _: expected,
            )

        self.assertEqual(check().capabilities, ("passage_lookup",))
        for table, kind in (
            ("reader_reference_links", "reader_reference_link"),  # a relied-on record
            ("passage_lookup", "passage_lookup"),  # a lookup row
        ):
            with self.subTest(changed=table):
                with db:
                    db.execute(f"DELETE FROM {table} WHERE reader_ref = 'Ps.13.1'")
                with self.assertRaisesRegex(RecordError, f"Saved {kind} differs"):
                    check()

    def test_a_gap_a_second_text_fills_keeps_its_status_and_carries_the_note(self):
        # A reader verse only the second text prints (as Susanna 1:1 in Theodotion) has no base
        # wording, so it stays a gap; its row names the native verse holding the wording.
        lines = [
            row(
                "2Sa.1.1#01=T",
                "δὲ ()",
                "",
                "",
                "",
                "Theodotion",
                "",
                "",
                "Theodotion 2Sa.1.1 tf/1935/word.tf#node-1",
            ),
            row("2Sa.1.2#01=R", "Καὶ ()", "", "G2532=C", "καί=", "Rahlfs"),
        ]
        source, data, storage = fixture.lxx_component(
            fixture.HEADER + lines, editions=["Rahlfs", "Theodotion"]
        )
        source = source.with_storage(storage)
        native = ["2Sa.1.1", "2Sa.1.2"]
        verses = book_verses(read_component(data, source), source, "2Sa")
        text = unit_evidence(verses, source, "2Sa", native).records
        readers = prepare_reader_reference_unit(data, source, "2Sa", native)
        anchors = chapter_anchors(reader_catalogue("2Sa")[1])[0][:2]
        lookup = build_lookup_output(text, readers, anchors, "2Sa")

        gap, base = lookup.rows("passage_lookup")
        verse = next(
            span
            for span in text.rows("native_span")
            if span["segments_json"][0]["unit_id"] == "2Sa.1.1"
        )
        self.assertEqual(verse["reading_kind"], "gap")
        self.assertEqual(
            (gap["status"], gap["gap_reason"] is not None), ("missing", True)
        )
        self.assertEqual(
            (gap["native_ref"], gap["span_id"], gap["notes_state"]),
            ("2Sa.1.1", verse["id"], "present"),
        )
        self.assertEqual(
            (gap["mapped_span_id"], gap["text_content_id"], gap["text_ranges_json"]),
            (None, None, None),
        )
        self.assertEqual(base["status"], "exact")
        # The gap's output relies on the verse's output, and D1 accepts the row.
        [output] = lookup.rows("prepared_output")
        self.assertIn(verse["output_id"], output["parameters_json"]["relies_on"])
        db = database()
        self.addCleanup(db.close)
        for records in (text, readers, lookup):
            save(records, db)
        self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])


if __name__ == "__main__":
    unittest.main()
