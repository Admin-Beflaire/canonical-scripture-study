"""P15-1 isolated cost/contract probe; no production reader, builder or migration.

A uses the real release/output contracts with one small output per record.
AD models A with delta membership instead of copying the full release.
B uses fixture-only immutable revisions. The common payloads are logical records,
not a substitute for the production passage and word-index implementations.
"""

import hashlib
import json
import unittest

from preparation_fixture import database, source_tree, text_a, text_b


def encoded(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True)


def digest(value):
    return hashlib.sha256(encoded(value).encode()).hexdigest()


def fixture_records():
    records = {}
    for source, native in (("heb", text_a()), ("grk", text_b())):
        for order, (unit, wording) in enumerate(native.units):
            prefix = f"{source}:{unit}"
            records[prefix, "text"] = [source, unit, wording]
            records[prefix, "lookup"] = [source, order, unit, unit, False]
    # Same reader reference points to the second witness's different native unit.
    records["grk:1.4", "lookup"] = ["grk", 3, "2.1", "1.4", False]
    records["heb:1.2", "lookup"][-1] = True
    records["heb:1.2", "note"] = ["heb", "1.2", "original", "synthetic receipt"]
    records["grk:1.3", "word"] = ["grk", "1.3", 0, "four", "old"]
    records["grk:1.3", "key:old"] = ["grk", "1.3", 0, "old"]
    return records


class Probe:
    def __init__(self, mode):
        self.db = database()
        self.mode = mode
        self.calls = 0
        self.last_calls = 0
        self.db.executescript("""
            CREATE TEMP TABLE pilot_values (
                slot TEXT, version INTEGER, value TEXT, evidence_id TEXT,
                PRIMARY KEY(slot, version));
            CREATE INDEX pilot_value_identity ON pilot_values(evidence_id);
            CREATE TEMP TABLE pilot_membership (
                slot TEXT, version INTEGER, output_id TEXT,
                PRIMARY KEY(slot,version));
            CREATE TEMP TABLE pilot_selection (
                id INTEGER PRIMARY KEY, current INTEGER, previous INTEGER);
            INSERT INTO pilot_selection VALUES(1,0,NULL);
            CREATE TEMP TABLE pilot_basis (
                version INTEGER PRIMARY KEY, correction TEXT NOT NULL);
        """)
        source_tree(self.db, "heb", "grk")
        for source in ("heb", "grk"):
            self.sql(
                "INSERT INTO admissions VALUES (?, ?, 'text', 'fixture', '[]', '[]', '[]', 1, 'not_allowed')",
                (source, source),
            )
        self.sql(
            """INSERT INTO maintenance_tasks VALUES
            ('done','fixture','done','fixture','{"kind":"correct"}',?,1,'completed',
             NULL,NULL,'quality','scope','{}')""",
            ("a" * 64,),
        )
        self.store(0, fixture_records(), None)
        self.db.commit()

    def sql(self, query, params=()):
        self.calls += 1
        return self.db.execute(query, params)

    def close(self):
        self.db.close()

    def current(self):
        return self.sql("SELECT current FROM pilot_selection WHERE id=1").fetchone()[0]

    def allowed(self):
        # The source set is fixed for both alternatives, not a walk of evidence.
        return (
            self.sql("""
            SELECT COUNT(*) FROM admissions a
            WHERE a.source_revision_id IN ('heb','grk') AND a.both_hosts_eligible=1
            AND NOT EXISTS (SELECT 1 FROM maintenance_exclusions e
              WHERE e.source_or_component_id IN (a.source_revision_id,a.component)
              AND e.active=1)
        """).fetchone()[0]
            == 2
        )

    def read(self, version, slot=None):
        query, params = self.read_query(version, slot)
        return {
            tuple(json.loads(row[0])): (json.loads(row[1]), row[2])
            for row in self.sql(query, params)
            if row[1] != "null"
        }

    def read_query(self, version, slot):
        if slot is not None and self.mode == "B":
            return (
                "SELECT slot,value,evidence_id FROM pilot_values "
                "WHERE slot=? AND version<=? ORDER BY version DESC LIMIT 1",
                (encoded(slot), version),
            )
        if slot is not None and self.mode == "AD":
            return (
                """SELECT v.slot,v.value,v.evidence_id FROM pilot_values v
                JOIN (SELECT output_id FROM pilot_membership
                    WHERE slot=? AND version<=? ORDER BY version DESC LIMIT 1) m
                ON m.output_id=v.evidence_id""",
                (encoded(slot), version),
            )
        if self.mode == "A":
            query = """
                SELECT v.slot,v.value,v.evidence_id FROM pilot_values v
                JOIN release_outputs r ON r.output_id=v.evidence_id
                WHERE r.release_id=?
            """
            params = (f"pilot-{version}",)
        elif self.mode == "AD":
            query = """
                SELECT v.slot,v.value,v.evidence_id FROM pilot_values v
                JOIN pilot_membership m ON m.output_id=v.evidence_id
                WHERE m.version=(SELECT MAX(p.version) FROM pilot_membership p
                    WHERE p.slot=m.slot AND p.version<=?)
            """
            params = (version,)
        else:
            query = """
                SELECT v.slot,v.value,v.evidence_id FROM pilot_values v
                WHERE v.version=(SELECT MAX(p.version) FROM pilot_values p
                    WHERE p.slot=v.slot AND p.version<=?)
            """
            params = (version,)
        if slot is not None:
            query += " AND v.slot=?"
            params += (encoded(slot),)
        query += " ORDER BY v.slot"
        return query, params

    def add_value(self, version, slot, value):
        identity = digest([slot, value])
        if self.mode != "B":
            if (
                value is None
                or self.sql(
                    "SELECT 1 FROM pilot_values WHERE evidence_id=?", (identity,)
                ).fetchone()
            ):
                return identity
        self.sql(
            "INSERT INTO pilot_values VALUES(?,?,?,?)",
            (encoded(slot), version, encoded(value), identity),
        )
        if self.mode != "B" and value is not None:
            self.sql(
                """INSERT OR IGNORE INTO prepared_outputs
                   VALUES(?, ?, ?, 'pilot/1', '{}', '{}', '{}')""",
                (identity, "pilot_" + slot[1], encoded([value[0]])),
            )
        return identity

    def release(self, version, members):
        release = f"pilot-{version}"
        self.sql(
            "INSERT INTO releases VALUES(?, 'fixture','fixture','{}','fixture','q','s')",
            (release,),
        )
        for identity in members:
            self.sql("INSERT INTO release_outputs VALUES(?,?)", (release, identity))
        self.sql(
            """UPDATE release_selection SET previous_release_id=current_release_id,
                current_release_id=? WHERE singleton_id=1""",
            (release,),
        )

    def store(self, version, changes, previous):
        if self.mode == "A":
            members = (
                {}
                if previous is None
                else {
                    slot: identity
                    for slot, (_, identity) in self.read(previous).items()
                }
            )
        for slot, value in sorted(changes.items()):
            identity = self.add_value(version, slot, value)
            if self.mode == "AD":
                self.sql(
                    "INSERT INTO pilot_membership VALUES(?,?,?)",
                    (encoded(slot), version, identity if value is not None else None),
                )
            if self.mode == "A":
                if value is None:
                    members.pop(slot, None)
                else:
                    members[slot] = identity
        if self.mode == "A":
            self.release(version, members.values())
        elif self.mode == "AD":
            # Candidate release metadata remains, but delta membership is a proposed
            # contract; do not select an incomplete real release in this fixture.
            self.sql(
                "INSERT INTO releases VALUES(?, 'fixture','fixture','{}','fixture','q','s')",
                (f"pilot-{version}",),
            )
        self.sql(
            "INSERT INTO pilot_basis VALUES(?,?)",
            (version, encoded(changes_as_list(changes))),
        )
        self.sql(
            "UPDATE pilot_selection SET current=?, previous=? WHERE id=1",
            (version, previous),
        )

    def change(self, requested, fail=False, scope=None):
        if scope is not None and any(slot[0] != scope for slot in requested):
            raise ValueError("scope")
        before = self.db.total_changes
        calls = self.calls
        with self.db:
            self.sql("BEGIN IMMEDIATE")
            previous = self.current()
            if not self.allowed():
                raise ValueError("rights")
            changes = {
                slot: value
                for slot, value in requested.items()
                if self.read(previous, slot).get(slot, (None, None))[0] != value
            }
            if changes:
                self.store(previous + 1, changes, previous)
                if fail:
                    raise ValueError("fixture failure")
        self.last_calls = self.calls - calls
        return self.db.total_changes - before

    def terminal_status(self):
        return self.sql(
            "SELECT state FROM maintenance_tasks WHERE id='done'"
        ).fetchone()[0]

    def retained(self):
        count, size = self.sql(
            "SELECT COUNT(*), SUM(length(CAST(value AS BLOB))) FROM pilot_values"
        ).fetchone()
        memberships = self.sql("SELECT COUNT(*) FROM release_outputs").fetchone()[0]
        delta_memberships = self.sql(
            "SELECT COUNT(*) FROM pilot_membership"
        ).fetchone()[0]
        return count, size, memberships + delta_memberships


def changes_as_list(changes):
    return [[list(slot), value] for slot, value in sorted(changes.items())]


NOTE = {("heb:1.2", "note"): ["heb", "1.2", "corrected", "synthetic correction"]}
WORD = {
    ("grk:1.3", "word"): ["grk", "1.3", 0, "four", "new"],
    ("grk:1.3", "key:old"): None,
    ("grk:1.3", "key:new"): ["grk", "1.3", 0, "new"],
}


class ScopedChangePilotTests(unittest.TestCase):
    def probes(self):
        for mode in ("A", "AD", "B"):
            probe = Probe(mode)
            self.addCleanup(probe.close)
            yield probe

    def exercise(self, probe):
        start = probe.read(0)
        query, params = probe.read_query(0, ("heb:1.2", "note"))
        plan = probe.sql("EXPLAIN QUERY PLAN " + query, params).fetchall()
        print(f"P15-1 {probe.mode} note lookup plan:", [row[3] for row in plan])
        before = probe.retained()
        note = probe.change(NOTE, scope="heb:1.2")
        note_calls = probe.last_calls
        after_note = probe.read(1)
        word = probe.change(WORD, scope="grk:1.3")
        word_calls = probe.last_calls
        current = probe.read(2)
        self.assertEqual(probe.read(0), start)
        self.assertEqual(probe.read(1), after_note)
        self.assertEqual(current["grk:1.4", "lookup"], start["grk:1.4", "lookup"])
        self.assertNotIn(("grk:1.3", "key:old"), current)
        self.assertEqual(current["grk:1.3", "key:new"][0][-1], "new")
        self.assertEqual(probe.change(WORD), 0)
        writes = probe.db.total_changes
        self.assertEqual(probe.terminal_status(), "completed")
        self.assertEqual(probe.db.total_changes, writes)
        for slot, record in start.items():
            if slot not in NOTE and slot not in WORD:
                self.assertEqual(current[slot], record)
        return current, (note, word, before, probe.retained(), note_calls, word_calls)

    def test_same_note_word_and_unchanged_records(self):
        results = [self.exercise(probe) for probe in self.probes()]
        self.assertEqual(results[0][0], results[1][0])
        self.assertEqual(results[1][0], results[2][0])
        print(
            "P15-1 fixture A/AD/B note,word,retained before/after:",
            [r[1] for r in results],
        )
        self.assertGreater(results[0][1][0], results[1][1][0])
        self.assertGreater(results[0][1][1], results[1][1][1])
        self.assertGreater(results[1][1][0], results[2][1][0])
        self.assertGreater(results[1][1][1], results[2][1][1])

    def test_insert_and_remove_note(self):
        slot = ("heb:1.1", "note")
        inserted = ["heb", "1.1", "inserted", "synthetic correction"]
        for probe in self.probes():
            before = probe.read(0)
            lookup = ("heb:1.1", "lookup")
            old_lookup = before[lookup][0]
            new_lookup = [*old_lookup[:-1], True]
            probe.change({slot: inserted, lookup: new_lookup}, scope="heb:1.1")
            self.assertEqual(probe.read(1)[slot][0], inserted)
            self.assertEqual(probe.read(1)[lookup][0], new_lookup)
            probe.change({slot: None, lookup: old_lookup}, scope="heb:1.1")
            self.assertEqual(probe.read(2), before)
            self.assertEqual(probe.read(1)[slot][0], inserted)

    def test_failure_and_recovery_are_atomic(self):
        for probe in self.probes():
            base = probe.read(0)
            with self.assertRaisesRegex(ValueError, "scope"):
                probe.change(NOTE, scope="grk:1.3")
            self.assertEqual(probe.current(), 0)
            with self.assertRaisesRegex(ValueError, "fixture failure"):
                probe.change(NOTE, fail=True)
            self.assertEqual(probe.current(), 0)
            self.assertEqual(probe.read(0), base)
            probe.change(NOTE)
            probe.change({slot: base[slot][0] for slot in NOTE})
            self.assertEqual(probe.read(2), base)
            probe.change(WORD)
            self.assertEqual(probe.read(2), base)
            self.assertEqual(probe.read(3)["grk:1.3", "word"][0][-1], "new")

    def test_rights_are_checked_even_for_recovery(self):
        for probe in self.probes():
            probe.change(NOTE)
            probe.db.execute(
                "UPDATE admissions SET both_hosts_eligible=0 WHERE id='grk'"
            )
            probe.db.commit()
            with self.assertRaisesRegex(ValueError, "rights"):
                probe.change(WORD)
            probe.db.execute(
                "UPDATE admissions SET both_hosts_eligible=1 WHERE id='grk'"
            )
            probe.db.execute(
                "INSERT INTO maintenance_exclusions VALUES('heb','fixture','done',1,1)"
            )
            probe.db.commit()
            with self.assertRaisesRegex(ValueError, "rights"):
                probe.change(
                    {
                        ("heb:1.2", "note"): [
                            "heb",
                            "1.2",
                            "original",
                            "synthetic receipt",
                        ]
                    }
                )
            self.assertEqual(probe.current(), 1)
