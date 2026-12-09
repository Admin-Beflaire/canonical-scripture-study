"""Construction checks for the next compact SQL contract, not live D1 acceptance."""

import sqlite3
import unittest

import test_active_scope_schema as schema


class CompactScopeSchemaTests(unittest.TestCase):
    def setUp(self):
        self.model = schema.ActiveScopeSchemaTests()
        self.model.setUp()
        self.addCleanup(self.model.doCleanups)
        self.db = self.model.db
        self.db.executescript(
            (schema.ROOT / "schemas/migrations/0028_control_state.sql").read_text(
                encoding="utf-8"
            )
        )

    def migrate(self):
        self.db.executescript(
            (schema.ROOT / "schemas/migrations/0030_compact_locators.sql").read_text(
                encoding="utf-8"
            )
        )

    def insert(self, table, **values):
        self.model.insert(table, **values)

    def stage(self, scope, generation, *, checked=True):
        self.model.stage(scope, generation, checked=checked)
        return self.db.execute(
            "SELECT index_id FROM scope_generation WHERE scope_id=? AND generation=?",
            (scope, generation),
        ).fetchone()[0]

    def shard(self, scope, name):
        self.insert(
            "object",
            id=name,
            scope_id=scope,
            component_id=f"{scope}-v1",
            object_key=f"serving/{scope}/{name}",
            byte_count=100,
        )
        return self.db.execute(
            "SELECT index_id FROM object WHERE id=?", (name,)
        ).fetchone()[0]

    def test_refuses_loaded_serving_data(self):
        self.model.stage_text()
        with self.assertRaises(sqlite3.IntegrityError):
            self.migrate()
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM passage").fetchone(), (1,))
        self.assertEqual(len(self.db.execute("PRAGMA table_info(passage)").fetchall()), 30)

    def test_compact_reference_and_late_unit_visibility(self):
        self.migrate()
        text = self.stage("text", 1, checked=False)
        shard = self.shard("text", "chapter")
        for native, reader, start in ((1, 10, 0), (2, None, 20), (3, None, 40)):
            self.insert(
                "passage",
                generation_id=text,
                nrsva=reader,
                native_ref=native,
                shard_id=shard,
                byte_offset=start,
                byte_length=20,
            )
        for ordinal, native, role in (
            (0, 2, "superscription"),
            (1, 3, "numbered_text"),
        ):
            self.insert(
                "passage_mapping",
                generation_id=text,
                nrsva=11,
                ordinal=ordinal,
                native_ref=native,
                role=role,
                status="partial",
                part_start=0,
                part_end=1,
                basis="checked fixture",
            )
        self.assertEqual(len(self.db.execute("PRAGMA table_info(passage)").fetchall()), 7)
        self.assertEqual(self.db.execute("SELECT * FROM active_passage").fetchall(), [])
        with self.assertRaises(sqlite3.IntegrityError):
            self.model.publish("text", 1)
        self.db.execute(
            "UPDATE scope_generation SET quality_receipt='q',command_scope_receipt='c' WHERE index_id=?",
            (text,),
        )
        self.model.publish("text", 1)
        self.assertEqual(
            self.db.execute(
                "SELECT native_ref,shard_id,byte_offset,byte_length FROM active_passage WHERE generation_id=? AND nrsva=10",
                (text,),
            ).fetchall(),
            [(1, shard, 0, 20)],
        )
        self.assertEqual(
            self.db.execute(
                "SELECT native_ref,role FROM active_passage_mapping WHERE generation_id=? AND nrsva=11 ORDER BY ordinal",
                (text,),
            ).fetchall(),
            [(2, "superscription"), (3, "numbered_text")],
        )
        self.model.add_scope("structure")
        structure = self.stage("structure", 1)
        self.insert(
            "literary_unit",
            id=1,
            generation_id=structure,
            target_generation_id=text,
            unit_key="account",
            reader_start=10,
            reader_end=11,
            native_start=1,
            native_end=3,
            subunits_json='[{"native_start":2,"native_end":3}]',
        )
        self.insert(
            "unit_range", unit_id=1, ordinal=0, shard_id=shard,
            byte_offset=0, byte_length=60,
        )
        self.db.execute("UPDATE passage SET unit_id=1 WHERE generation_id=?", (text,))
        self.assertEqual(
            self.db.execute("SELECT unit_id FROM active_passage WHERE nrsva=10").fetchone(),
            (None,),
        )
        self.model.publish("structure", 1)
        self.assertEqual(
            self.db.execute("SELECT unit_id FROM active_passage WHERE nrsva=10").fetchone(),
            (1,),
        )
        self.assertEqual(
            self.db.execute("SELECT shard_id,byte_offset,byte_length FROM active_unit_range").fetchall(),
            [(shard, 0, 60)],
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE object SET state='deleting' WHERE index_id=?", (shard,))

    def test_relationship_endpoints_and_shared_aid_locator(self):
        self.migrate()
        self.model.add_scope("relations")
        gen = self.stage("relations", 1)
        shard = self.shard("relations", "assertions")
        self.insert(
            "relationship",
            id=1, generation_id=gen, native_key="quote", kind="quotation",
            direction="directed", status="composite", shard_id=shard,
            byte_offset=0, byte_length=20,
        )
        for ordinal, book, first, last, role in (
            (0, "Heb", 80, 80, "quoting"),
            (1, "Ps", 10, 12, "quoted"),
            (2, "2Sa", 40, 40, "quoted"),
        ):
            self.insert(
                "relationship_member", relationship_id=1, ordinal=ordinal,
                scheme="nrsva/1", book=book, first=first, last=last,
                role=role, status="exact",
            )
        self.assertEqual(self.db.execute("SELECT * FROM active_relationship").fetchall(), [])
        self.model.publish("relations", 1)
        for book, anchor in (("Heb", 80), ("Ps", 11), ("2Sa", 40)):
            self.assertEqual(
                self.db.execute(
                    "SELECT relationship_id FROM active_relationship_member WHERE scheme='nrsva/1' AND book=? AND first<=? AND last>=?",
                    (book, anchor, anchor),
                ).fetchall(),
                [(1,)],
            )
        self.model.add_scope("aid")
        aid = self.stage("aid", 1)
        article = self.shard("aid", "articles")
        self.insert(
            "index_namespace",
            id=1, generation_id=aid, kind="aid", family="lexicon_entry",
            language="greek", method_version="entry/1",
            coverage_json='{"state":"available"}', component_ids_json='["aid-v1"]',
        )
        for key in ("G0001", "G0001A"):
            self.insert(
                "aid_entry", namespace_id=1, key=key, shard_id=article,
                byte_offset=0, byte_length=20,
            )
        self.model.publish("aid", 1)
        self.assertEqual(
            self.db.execute("SELECT DISTINCT shard_id,byte_offset,byte_length FROM active_aid_entry").fetchall(),
            [(article, 0, 20)],
        )
        self.db.execute("UPDATE source_component SET withdrawn=1 WHERE id='aid-v1'")
        self.assertEqual(self.db.execute("SELECT * FROM active_aid_entry").fetchall(), [])


if __name__ == "__main__":
    unittest.main()
