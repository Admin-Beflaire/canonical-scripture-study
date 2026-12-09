"""Isolated target schema checks using the existing Shared contract fixtures."""

from hashlib import sha256
import json
from pathlib import Path
import sqlite3
import unittest

from css_shared import decode_positions, dependency_id, position_pages

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = json.loads(
    (ROOT / "tests/conformance/scope-evidence.v1.json").read_text(encoding="utf-8")
)


def fixture(name, **fields):
    return next(
        item["value"]
        for item in FIXTURE["records"]
        if item["name"] == name
        and item["valid"]
        and all(item["value"].get(k) == v for k, v in fields.items())
    )


BASIS = fixture("scope_basis", reader_scheme_version="nrsva/1")
OBJECT = fixture("serving_object", state="available")
LOCATOR = fixture("evidence_locator")
SUPERSCRIPTION = fixture("reader_mapping", role="superscription")
REVISION = BASIS["source_revision_id"]


def revision(scope, suffix="v1"):
    return (
        REVISION
        if (scope, suffix) == ("text", "v1")
        else f"{REVISION}-{scope}-{suffix}"
    )


def reference(scope, unit):
    return {
        **LOCATOR["reference"],
        "source_revision_id": revision(scope),
        "segments": [{"unit_id": unit, "start": 0, "end": 1}],
    }


def encoded(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True)


def digest(value):
    return sha256(encoded(value).encode("utf-8")).hexdigest()


def dependency(value, revision=REVISION):
    return dependency_id(
        {
            "source_revision_id": revision,
            "coordinate_version": BASIS["coordinate_version"],
            "format": BASIS["format"],
            "input_method_digest": OBJECT["input_method_digest"],
            "record_digest": digest(value),
        }
    )


def direct_statement(name):
    """One fixed statement, exactly as Study's query module declares it."""
    module = (ROOT / "services/study/src/read/queries.ts").read_text(encoding="utf-8")
    constant = name.upper().replace("-", "_")
    return module.split(f"export const {constant} = `\n", 1)[1].split("\n`;", 1)[0]


class ActiveScopeSchemaTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.execute("PRAGMA foreign_keys = ON")
        # Match the D1 compound SELECT limit, including expanded views.
        self.db.setlimit(sqlite3.SQLITE_LIMIT_COMPOUND_SELECT, 5)
        for migration in (
            "0025_active_scope.sql",
            "0026_direct_indexes.sql",
            "0027_source_row_indexes.sql",
            "0029_retained_input.sql",
        ):
            self.db.executescript(
                (ROOT / "schemas/migrations" / migration).read_text(encoding="utf-8")
            )
        self.add_scope("text")

    def insert(self, table, **values):
        names = ", ".join(values)
        parameters = ", ".join("?" for _ in values)
        self.db.execute(
            f"INSERT INTO {table} ({names}) VALUES ({parameters})",
            tuple(values.values()),
        )

    def rows(self, query, *params):
        return self.db.execute(query, params).fetchall()

    def direct_query(self, name, **params):
        self.db.row_factory = sqlite3.Row
        try:
            return [
                dict(row) for row in self.db.execute(direct_statement(name), params)
            ]
        finally:
            self.db.row_factory = None

    def scope_query(self, name, scope="text", **params):
        return self.direct_query(
            name,
            scope_id=scope,
            generation=1,
            basis=digest([scope, 1]),
            **params,
        )

    def route(self, scope):
        self.insert(
            "book_route",
            scope_id=scope,
            generation=1,
            scheme="nrsva/1",
            book_alias="Ps",
            coverage_state="available",
            dependency_id=dependency("route", revision(scope)),
        )

    def add_scope(
        self,
        scope,
        kind="bible",
        *,
        visibility="study",
        native_scope=None,
        languages=("grc",),
        textual_basis=None,
        **component_fields,
    ):
        self.insert(
            "source",
            id=scope,
            source_key=scope,
            work_id="work",
            edition_id=scope,
            representation_id=scope,
            kind=kind,
            languages_json=encoded(list(languages)),
            native_scheme="synthetic-native/1",
            attribution_json="{}",
            textual_basis=textual_basis,
        )
        self.insert(
            "scope",
            id=scope,
            source_id=scope,
            native_scope=native_scope or BASIS["native_scope"],
        )
        self.component(scope, "v1", visibility=visibility, **component_fields)

    def component(
        self,
        scope,
        suffix,
        *,
        visibility="study",
        eligible=1,
        source_revision_id=None,
        component="text",
        input_identity="protected-input",
    ):
        self.insert(
            "source_component",
            id=f"{scope}-{suffix}",
            source_id=scope,
            source_revision_id=source_revision_id or revision(scope, suffix),
            component=component,
            origin="synthetic fixture",
            input_identity=input_identity,
            attribution_json="{}",
            terms_basis="synthetic fixture only",
            notices_json="[]",
            restrictions_json="[]",
            admission_ref="fixture-admission",
            retention_allowed=1,
            preparation_allowed=1,
            both_hosts_eligible=eligible,
            public_redistribution="not_allowed",
            visibility=visibility,
        )

    def stage(self, scope, generation, suffix="v1", *, checked=True):
        self.insert(
            "scope_generation",
            scope_id=scope,
            generation=generation,
            component_id=f"{scope}-{suffix}",
            reader_scheme_version=BASIS["reader_scheme_version"],
            coordinate_version=BASIS["coordinate_version"],
            format=BASIS["format"],
            basis_digest=digest([scope, generation]),
            capabilities_json='["reference"]',
            coverage_json='{"reference":{"state":"available"}}',
            coverage_state="available",
            quality_receipt="private-quality" if checked else None,
            command_scope_receipt="private-scope" if checked else None,
        )

    def add_object(self, scope, object_id, suffix="v1"):
        self.insert(
            "object",
            id=object_id,
            scope_id=scope,
            component_id=f"{scope}-{suffix}",
            object_key=f"serving/{scope}/{object_id}",
            byte_count=OBJECT["byte_count"],
            sha256=OBJECT["sha256"],
            format=OBJECT["format"],
            input_method_digest=OBJECT["input_method_digest"],
            header_length=OBJECT["header"]["byte_length"],
            header_digest=OBJECT["header"]["sha256"],
            retire_after=123,
        )

    def passage(self, generation=1, **overrides):
        values = {
            "scope_id": "text",
            "generation": generation,
            "component_id": "text-v1",
            "scheme": BASIS["reader_scheme_version"],
            "reference_key": "Ps.3.1",
            "role": "word_lines",
            "piece": 0,
            "reference_ordinal": 1,
            "native_order": 1,
            "native_ref_json": encoded(LOCATOR["reference"]),
            "mapping_state": "exact",
            "mapping_basis": "fixture",
            "coverage_state": "available",
            "object_id": "object-1",
            "byte_start": LOCATOR["range"]["byte_offset"],
            "byte_length": LOCATOR["range"]["byte_length"],
            "sha256": LOCATOR["range"]["sha256"],
            "dependency_id": LOCATOR["dependency_id"],
        }
        self.insert("passage", **{**values, **overrides})

    def stage_text(self, generation=1, *, checked=True):
        self.stage("text", generation, checked=checked)
        if generation == 1:
            self.add_object("text", "object-1")
        self.passage(generation)

    def publish(self, scope, generation, expected=None):
        # A caller also binds the expected prior basis and transaction outcome.
        return self.db.execute(
            """UPDATE scope SET active_generation = ?
            WHERE id = ? AND active_generation IS ?""",
            (generation, scope, expected),
        ).rowcount

    def test_only_checked_eligible_active_records_are_visible(self):
        self.stage_text(checked=False)
        self.assertEqual(self.rows("SELECT id FROM active_source"), [])
        with self.assertRaises(sqlite3.IntegrityError):
            self.publish("text", 1)
        self.db.execute(
            """UPDATE scope_generation SET quality_receipt = 'fixture',
            command_scope_receipt = 'fixture' WHERE scope_id = 'text'"""
        )
        self.assertEqual(self.publish("text", 1), 1)
        self.assertEqual(self.rows("SELECT generation FROM active_passage"), [(1,)])

        self.component("text", "v2")
        self.stage("text", 2, "v2")
        self.passage(2)
        self.assertEqual(
            self.rows("SELECT source_revision_id FROM active_component"),
            [(REVISION,)],
        )
        self.assertEqual(self.rows("SELECT generation FROM active_scope"), [(1,)])
        self.assertEqual(self.publish("text", 2), 0)
        self.component("text", "blocked", eligible=0)
        self.stage("text", 3, "blocked")
        self.passage(3)
        with self.assertRaises(sqlite3.IntegrityError):
            self.publish("text", 3, expected=1)

        self.add_scope("private", visibility="private")
        self.stage("private", 1)
        self.insert(
            "book_route",
            scope_id="private",
            generation=1,
            scheme="nrsva/1",
            book_alias="Private",
            coverage_state="available",
            dependency_id=dependency("private-route", revision("private")),
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.publish("private", 1)
        self.assertEqual(self.rows("SELECT id FROM active_source"), [("text",)])
        self.assertEqual(self.rows("SELECT * FROM active_book_route"), [])
        self.assertNotIn(
            "quality_receipt",
            [c[0] for c in self.db.execute("SELECT * FROM active_scope").description],
        )
        self.db.execute(
            "UPDATE source_component SET withdrawn = 1 WHERE id = 'text-v1'"
        )
        self.assertEqual(self.rows("SELECT * FROM active_passage"), [])
        self.assertEqual(self.rows("SELECT * FROM active_object"), [])
        self.assertEqual(self.rows("SELECT * FROM active_source"), [])

    def test_native_ranges_notes_and_independent_structure(self):
        self.stage_text()
        self.passage(
            role="superscription",
            native_ref_json=encoded(SUPERSCRIPTION["targets"][0]),
            mapped_ref_json=encoded(SUPERSCRIPTION["targets"][0]),
            dependency_id=dependency(SUPERSCRIPTION),
        )
        for verse, state in enumerate(("known_empty", "missing"), start=1):
            self.passage(
                role="notes",
                reference_key=f"Ps.3.{verse}",
                reference_ordinal=verse,
                native_order=verse,
                native_ref_json=encoded(reference("text", f"Psa.3.{verse}")),
                coverage_state=state,
                gap_reason="unavailable notes" if state == "missing" else None,
                object_id=None,
                byte_start=None,
                byte_length=None,
                sha256=None,
                dependency_id=dependency(state),
            )
        self.insert(
            "book_route",
            scope_id="text",
            generation=1,
            scheme="nrsva/1",
            book_alias="Ps",
            coverage_state="available",
            dependency_id=dependency("route"),
        )
        self.publish("text", 1)
        self.assertEqual(
            self.rows(
                "SELECT coverage_state FROM active_passage WHERE role = 'notes' ORDER BY reference_ordinal"
            ),
            [("known_empty",), ("missing",)],
        )
        self.assertEqual(
            self.rows("SELECT * FROM active_passage WHERE reference_key = 'Ps.3.3'"),
            [],
        )
        self.assertEqual(
            self.rows(
                """SELECT json_extract(native_ref_json, '$.segments[0].unit_id')
                FROM active_passage WHERE role = 'superscription'"""
            ),
            [("Psa.3.0",)],
        )
        self.assertEqual(
            self.rows("SELECT header_length, header_digest FROM active_object"),
            [(OBJECT["header"]["byte_length"], OBJECT["header"]["sha256"])],
        )
        before = self.rows(
            "SELECT * FROM active_passage ORDER BY reference_key, role, piece"
        )
        self.add_scope("structure", "literary")
        self.stage("structure", 1)
        self.add_object("structure", "unit-object")
        self.add_structure()
        self.publish("structure", 1)
        self.assertEqual(
            self.rows(
                """SELECT * FROM active_passage WHERE scope_id = 'text'
                ORDER BY reference_key, role, piece"""
            ),
            before,
        )
        self.assertEqual(
            self.rows(
                """SELECT target_start, target_end, participant_role, object_id
                FROM active_passage WHERE role = 'unit_span' ORDER BY piece"""
            ),
            [("Ps.3.1", "Ps.3.3", "first", None), ("Ps.3.1", "Ps.3.1", "second", None)],
        )

        self.assertEqual(
            self.rows(
                """SELECT role FROM active_passage WHERE scope_id = 'structure'
                ORDER BY role, piece"""
            ),
            [("unit_link",), ("unit_span",), ("unit_span",)],
        )
        self.component("structure", "v2")
        self.add_object("structure", "unit-object-v2", "v2")
        corrected_ref = {
            **reference("structure", "unit.1"),
            "source_revision_id": revision("structure", "v2"),
        }
        self.db.execute(
            """UPDATE literary_unit SET component_id = 'structure-v2',
            object_id = 'unit-object-v2', native_ref_json = ?, dependency_id = ?
            WHERE scope_id = 'structure' AND unit_key = 'unit'""",
            (
                encoded(corrected_ref),
                dependency("corrected-unit", revision("structure", "v2")),
            ),
        )
        self.assertEqual(
            self.rows("SELECT component_id FROM active_literary_unit"),
            [("structure-v2",)],
        )
        self.assertEqual(
            self.rows("SELECT * FROM active_passage WHERE scope_id = 'structure'"),
            [],
        )

    def add_structure(self, unit="unit", spans=((0, 3, "first"), (1, 1, "second"))):
        self.insert(
            "literary_unit",
            scope_id="structure",
            generation=1,
            component_id="structure-v1",
            unit_key=unit,
            native_ref_json=encoded(reference("structure", f"{unit}.1")),
            kind="relationship",
            direction="forward",
            basis_json="{}",
            mapping_state="exact",
            uncertainty="fixture",
            coverage_state="available",
            object_id="unit-object",
            byte_start=3,
            byte_length=4,
            sha256=LOCATOR["range"]["sha256"],
            dependency_id=dependency(unit, revision("structure")),
        )
        for piece, end, label in spans:
            self.insert(
                "passage",
                scope_id="structure",
                generation=1,
                component_id="structure-v1",
                scheme="nrsva/1",
                reference_key="Ps.3.1",
                role="unit_span",
                unit_key=unit,
                piece=piece,
                mapping_state="exact",
                mapping_basis="fixture",
                coverage_state="available",
                target_scheme="nrsva/1",
                target_book="Ps",
                target_start="Ps.3.1",
                target_end=f"Ps.3.{end}",
                target_start_ordinal=1,
                target_end_ordinal=end,
                participant_role=label,
                dependency_id=dependency([unit, piece], revision("structure")),
            )
        self.insert(
            "passage",
            scope_id="structure",
            generation=1,
            component_id="structure-v1",
            scheme="nrsva/1",
            reference_key="Ps.3.1",
            role="unit_link",
            unit_key=unit,
            piece=0,
            mapping_state="exact",
            mapping_basis="fixture",
            coverage_state="available",
            dependency_id=dependency([unit, "link"], revision("structure")),
        )

    def test_object_identity_attachment_and_publication_guards(self):
        self.stage_text()
        with self.assertRaises(sqlite3.IntegrityError):
            self.passage(piece=1, byte_start=OBJECT["byte_count"])
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE object SET header_digest = ?", (digest("new"),))
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE passage SET sha256 = ?", (digest("new"),))
        self.db.execute("UPDATE object SET state = 'deleting'")
        with self.assertRaises(sqlite3.IntegrityError):
            self.passage(piece=1)
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE passage SET dependency_id = ?", (digest("new"),))
        with self.assertRaises(sqlite3.IntegrityError):
            self.publish("text", 1)
        self.db.execute("UPDATE object SET state = 'retired'")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("UPDATE object SET state = 'available'")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT OR REPLACE INTO object SELECT * FROM object")
        self.add_object("text", "replacement")
        self.db.execute(
            "UPDATE passage SET object_id = 'replacement', dependency_id = ?",
            (dependency("replacement"),),
        )
        self.publish("text", 1)
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "UPDATE object SET state = 'deleting' WHERE id = 'replacement'"
            )

    def test_exact_key_migration_refuses_prepared_namespace(self):
        # Exercise the already-applied schema, not just a fresh database.
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.execute("PRAGMA foreign_keys = ON")
        for migration in ("0025_active_scope.sql", "0026_direct_indexes.sql"):
            self.db.executescript(
                (ROOT / "schemas/migrations" / migration).read_text(encoding="utf-8")
            )
        self.add_scope("text")
        self.stage_text()
        self.declare_exact_namespaces(("lemma", ["text-v1"]))
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.executescript(
                (ROOT / "schemas/migrations/0027_source_row_indexes.sql").read_text(
                    encoding="utf-8"
                )
            )
        columns = self.rows("PRAGMA table_info(exact_key)")
        self.assertIn("qualifier_kind", {column[1] for column in columns})

    def test_exact_keys_and_source_only_packages(self):
        self.stage_text()
        self.declare_exact_namespaces(("lemma", ["text-v1"]))
        self.add_key_pages([(1, 1, 0, 0, 0)], key="fixture")
        self.insert(
            "exact_key",
            scope_id="text",
            generation=1,
            component_id="text-v1",
            family="lemma",
            language="grc",
            key="absent",
            method_version="fixture/1",
            ordinal=0,
            kind="gap",
            coverage_state="known_empty",
            dependency_id=dependency("absent"),
        )
        self.publish("text", 1)
        self.assertEqual(
            self.rows("SELECT hit_count FROM active_exact_key WHERE key = 'fixture'"),
            [(1,)],
        )
        self.assertEqual(
            self.rows(
                "SELECT coverage_state FROM active_exact_key WHERE key = 'absent'"
            ),
            [("known_empty",)],
        )
        self.assertEqual(
            self.rows(
                "SELECT coverage_state FROM active_exact_key WHERE key = 'unknown'"
            ),
            [],
        )
        self.add_scope("package", "package")
        self.stage("package", 1)
        self.insert(
            "scope_package",
            scope_id="package",
            generation=1,
            component_id="package-v1",
            subject="fixture question",
            dependency_id=dependency("package", revision("package")),
        )
        self.insert(
            "package_entry",
            scope_id="package",
            generation=1,
            ordinal=0,
            kind="held",
            target_scope_id="text",
            target_dependency_id=LOCATOR["dependency_id"],
            native_ref_json=encoded(LOCATOR["reference"]),
            attribution="fixture",
        )
        self.insert(
            "package_entry",
            scope_id="package",
            generation=1,
            ordinal=1,
            kind="not_held",
            external_locator="external reference",
            attribution="fixture external",
        )
        self.publish("package", 1)
        self.assertEqual(
            self.rows("SELECT kind FROM active_package_entry ORDER BY ordinal"),
            [("held",), ("not_held",)],
        )
        self.stage_text(2)
        self.assertEqual(self.publish("text", 2, expected=1), 1)
        # Replacing a generation does not invalidate unchanged evidence.
        self.assertEqual(len(self.rows("SELECT * FROM active_package_entry")), 2)
        self.db.execute(
            "UPDATE passage SET dependency_id = ? WHERE generation = 2",
            (dependency("corrected"),),
        )
        self.assertEqual(
            self.rows("SELECT kind FROM active_package_entry"), [("not_held",)]
        )

    def add_key_pages(
        self, positions, *, key="G3056a", family="lemma", components=None
    ):
        for ordinal, data in enumerate(position_pages(positions, 2)):
            self.insert(
                "exact_key",
                scope_id="text",
                generation=1,
                component_id=components[ordinal] if components else "text-v1",
                family=family,
                language="grc",
                key=key,
                method_version="fixture/1",
                ordinal=ordinal,
                kind="positions",
                coverage_state="available",
                positions=data,
                hit_count=len(data) // 20,
                dependency_id=dependency([family, ordinal, key]),
            )

    def direct_requests(self, *requests, after=-1):
        return encoded(
            [
                {
                    "scope_id": "text",
                    "generation": 1,
                    "basis": digest(["text", 1]),
                    "family": family,
                    "language": "grc",
                    "key": key,
                    "method_version": "fixture/1",
                    "capability": "lemma_search",
                    "after_ordinal": after,
                    "limit": 1,
                }
                for key, family in requests
            ]
        )

    def declare_exact_namespaces(self, *namespaces):
        self.db.execute(
            """UPDATE scope_generation SET capabilities_json = ?,
              coverage_json = ? WHERE scope_id = 'text' AND generation = 1""",
            (
                encoded(["reference", "lemma_search"]),
                encoded(
                    {
                        "exact_keys": [
                            {
                                "family": family,
                                "language": "grc",
                                "method_version": "fixture/1",
                                "state": "available",
                                "index_encoding": "direct-positions/1",
                                "component_ids": components,
                            }
                            for family, components in namespaces
                        ]
                    }
                ),
            ),
        )

    def test_direct_keys_count_distinct_positions_across_pages(self):
        self.stage_text()
        base = [(3, 1, 2, 0, 0), (1, 1, 0, 0, 0), (1, 1, 0, 0, 1)]
        self.component("text", "v2")
        self.add_scope("lexicon", "aid")
        self.declare_exact_namespaces(
            ("lemma", ["text-v1", "text-v2", "lexicon-v1"]), ("grammar", ["text-v1"])
        )
        self.add_key_pages([*base, base[0]], components=("text-v1", "text-v2"))
        # Another key family has independent coverage and remains eligible.
        grammar = [(1, 1, 2, 0, 0), (2, 1, 0, 0, 0)]
        self.add_key_pages(grammar, key="N-NSM", family="grammar")
        self.publish("text", 1)
        requests = (
            ("G3056a", "lemma"),
            ("N-NSM", "grammar"),
            ("absent", "lemma"),
            ("absent", "form"),
        )
        rows = self.direct_query("exact-key", requests=self.direct_requests(*requests))
        self.assertEqual([r["position_count"] for r in rows], [3, 2, 0, None])
        self.assertEqual(
            decode_positions(rows[0]["positions"], 2), tuple(sorted(base)[:2])
        )
        self.assertEqual(decode_positions(rows[1]["positions"], 2), tuple(grammar))
        self.assertIsNotNone(rows[2]["namespace"])
        self.assertIsNone(rows[3]["namespace"])
        continuation = self.direct_query(
            "exact-key", requests=self.direct_requests(requests[0], after=0)
        )[0]
        self.assertEqual(continuation["position_count"], 3)
        self.assertEqual(continuation["remaining_rows"], 1)
        self.assertEqual(decode_positions(continuation["positions"], 1), (base[0],))
        exhausted = self.direct_query(
            "exact-key", requests=self.direct_requests(requests[0], after=1)
        )[0]
        self.assertEqual(exhausted["position_count"], 3)
        self.assertEqual(exhausted["remaining_rows"], 0)
        self.assertIsNone(exhausted["ordinal"])
        # A lexical analysis dependency can be withdrawn independently.
        self.db.execute(
            "UPDATE source_component SET withdrawn = 1 WHERE id = 'lexicon-v1'"
        )
        withheld = self.direct_query(
            "exact-key", requests=self.direct_requests(*requests)
        )
        self.assertEqual([r["position_count"] for r in withheld], [None, 2, None, None])
        self.db.execute(
            "UPDATE source_component SET withdrawn = 0 WHERE id = 'lexicon-v1'"
        )
        # A page component can be withdrawn without withdrawing the scope's
        # generation component. Even an unlisted key loses complete coverage.
        self.db.execute(
            "UPDATE source_component SET withdrawn = 1 WHERE id = 'text-v2'"
        )
        with self.assertRaisesRegex(sqlite3.IntegrityError, "Coverage omits"):
            self.declare_exact_namespaces(
                ("lemma", ["text-v1"]), ("grammar", ["text-v1"])
            )
        withheld = self.direct_query(
            "exact-key", requests=self.direct_requests(*requests)
        )
        self.assertEqual([r["position_count"] for r in withheld], [None, 2, None, None])
        for row in (withheld[0], withheld[2]):
            for field in (
                "namespace",
                "ordinal",
                "positions",
                "matching_rows",
                "remaining_rows",
                "incomplete_rows",
                "source_revision_id",
            ):
                self.assertIsNone(row[field])

    def passage_query(self, **overrides):
        params = {
            "scheme": "nrsva/1",
            "book": "Ps",
            "references": encoded(["Ps.3.1", "Ps.3.2"]),
            "first_ordinal": 1,
            "last_ordinal": 3,
            "after_native": -1,
            "after_reference": -1,
            "after_key": "",
            "after_role": "",
            "after_piece": -1,
            "limit": 10,
            "dependencies_only": 0,
        }
        return self.scope_query("reference", **{**params, **overrides})

    def test_direct_reference_and_late_spans_cross_shards(self):
        self.stage_text()
        self.route("text")
        self.add_object("text", "chapter-two")
        self.passage(
            reference_key="Ps.3.2",
            native_ref_json=encoded(reference("text", "Psa.3.2")),
            reference_ordinal=2,
            native_order=0,
            object_id="chapter-two",
            dependency_id=dependency("chapter-two"),
        )
        self.publish("text", 1)
        route_params = {
            "scheme": "nrsva/1",
            "books": encoded(["Ps"]),
            "language": "grc",
            "capability": "reference",
            "supported_only": 0,
            "kind": None,
            "source_id": None,
            "after_source": "",
            "after_extent": -1,
            "after_scope": "",
            "limit": 10,
        }
        routes = self.direct_query("routes", **route_params)
        self.assertEqual(
            [(r["scope_id"], r["capability_supported"]) for r in routes], [("text", 1)]
        )
        self.assertEqual(
            self.direct_query("routes", **{**route_params, "language": "heb"}), []
        )
        before = self.passage_query()
        self.assertEqual([p["object_id"] for p in before], ["chapter-two", "object-1"])
        self.assertEqual(self.passage_query(references=None), before)
        first = self.passage_query(limit=1)[0]
        self.assertEqual(
            self.passage_query(
                after_native=first["native_order"],
                after_reference=first["reference_ordinal"],
                after_key=first["reference_key"],
                after_role=first["role"],
                after_piece=first["piece"],
            ),
            before[1:],
        )
        narrow = self.passage_query(dependencies_only=1)
        self.assertEqual(
            [p["dependency_id"] for p in narrow], [p["dependency_id"] for p in before]
        )
        self.assertTrue(all(p["object_key"] is None for p in narrow))
        self.stage_checked_structure()
        links = self.scope_query(
            "unit-links",
            scope="structure",
            scheme="nrsva/1",
            book="Ps",
            references=encoded(["Ps.3.1"]),
            after_source="",
            after_scope="",
            after_key="",
            after_unit="",
            after_piece=-1,
            limit=10,
        )
        self.assertEqual({link["unit_key"] for link in links}, {"unit", "nested"})
        members = self.scope_query(
            "unit-members",
            scope="structure",
            unit_keys=encoded(["unit"]),
            after_unit="",
            after_piece=-1,
            limit=10,
        )
        self.assertEqual([m["participant_role"] for m in members], ["first", "second"])
        self.assertEqual(self.passage_query(), before)
        with self.assertRaisesRegex(sqlite3.IntegrityError, "inactive scope"):
            self.add_direct_range("unit", 0, "object-1", 2, 3)
        direct = self.direct_unit_ranges()
        self.assertEqual(
            [(r["span_piece"], r["object_id"]) for r in direct],
            [(0, "chapter-two"), (0, "object-1"), (1, "object-1")],
        )
        self.assertEqual(self.passage_query(), before)
        self.assertEqual(self.direct_unit_ranges(limit=1), direct[:1])
        self.check_nested_ranges(direct)
        # The query must still resolve the direct ranges without verse-index rows.
        self.db.execute("DELETE FROM passage WHERE scope_id = 'text'")
        self.assertEqual(self.direct_unit_ranges(), direct)
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute(
                "UPDATE object SET state = 'deleting' WHERE id = 'chapter-two'"
            )
        self.db.execute(
            """DELETE FROM unit_text_range WHERE unit_key = 'unit'
            AND span_piece = 0 AND range_piece = 1"""
        )
        partial = self.direct_unit_ranges()
        self.assertEqual(
            [(row["span_piece"], row["object_id"]) for row in partial],
            [(0, None), (1, "object-1")],
        )
        # A correction to the selected text basis must not return a stale locator.
        self.db.execute(
            "UPDATE scope_generation SET basis_digest = ? WHERE scope_id = 'text'",
            (digest("corrected text basis"),),
        )
        unavailable = self.direct_unit_ranges()
        self.assertEqual(
            [
                (row["span_piece"], row["object_id"], row["coverage_state"])
                for row in unavailable
            ],
            [(0, None, "unresolved"), (1, None, "unresolved")],
        )

    def stage_checked_structure(self):
        self.add_scope("structure", "literary")
        self.stage("structure", 1, checked=False)
        self.route("structure")
        self.add_object("structure", "unit-object")
        self.add_structure()
        self.add_structure("nested", ((0, 1, "nested"),))
        # A complete range list is not a publication receipt.
        self.add_direct_range("unit", 0, "chapter-two", 0, 2)
        self.add_direct_range("unit", 0, "object-1", 1, 2)
        self.add_direct_range("unit", 1, "object-1", 0, 1)
        self.add_direct_range("nested", 0, "object-1", 0, 1)
        self.assertEqual(self.direct_unit_ranges(), [])
        with self.assertRaises(sqlite3.IntegrityError):
            self.publish("structure", 1)
        self.db.execute(
            """UPDATE scope_generation SET quality_receipt = 'fixture',
              command_scope_receipt = 'fixture' WHERE scope_id = 'structure'"""
        )
        self.assertEqual(self.direct_unit_ranges(), [])
        self.assertEqual(self.publish("structure", 1), 1)

    def check_nested_ranges(self, outer):
        overlaps = self.scope_query(
            "unit-overlap",
            scope="structure",
            scheme="nrsva/1",
            book="Ps",
            first_ordinal=1,
            last_ordinal=3,
            target_source_id="text",
            after_start=-1,
            after_end=-1,
            after_unit="",
            after_piece=-1,
            limit=10,
        )
        self.assertEqual({row["unit_key"] for row in overlaps}, {"unit", "nested"})
        both = self.direct_unit_ranges(unit_keys=encoded(["unit", "nested"]))
        self.assertEqual(
            [row["unit_key"] for row in both], ["unit", "unit", "unit", "nested"]
        )
        self.assertEqual(both[-1]["object_id"], outer[1]["object_id"])
        self.assertEqual(both[-1]["byte_start"], outer[1]["byte_start"])
        self.assertEqual(both[-1]["byte_length"], outer[1]["byte_length"])

    def add_direct_range(self, unit, span_piece, object_id, piece, count):
        span_dependency = self.rows(
            """SELECT dependency_id FROM passage WHERE scope_id = 'structure'
            AND generation = 1 AND unit_key = ? AND role = 'unit_span' AND piece = ?""",
            unit,
            span_piece,
        )[0][0]
        values = {
            "scope_id": "structure",
            "generation": 1,
            "unit_key": unit,
            "span_piece": span_piece,
            "span_dependency_id": span_dependency,
            "target_scope_id": "text",
            "target_generation": 1,
            "target_basis_digest": digest(["text", 1]),
            "component_id": "text-v1",
            "range_piece": piece,
            "range_count": count,
            "native_ref_json": encoded(reference("text", f"Psa.3.{piece + 1}")),
            "mapping_state": "exact",
            "mapping_basis": "checked fixture",
            "coverage_state": "available",
            "object_id": object_id,
            "byte_start": 3,
            "byte_length": 4,
            "sha256": LOCATOR["range"]["sha256"],
            "dependency_id": dependency([unit, span_piece, object_id]),
        }
        self.insert("unit_text_range", **values)

    def direct_unit_ranges(self, **overrides):
        params = {
            "unit_keys": encoded(["unit"]),
            "target_source_id": "text",
            "language": "grc",
            "capability": "reference",
            "after_request": -1,
            "after_source": "",
            "after_span": -1,
            "after_extent": -1,
            "after_scope": "",
            "after_range": -1,
            "limit": 10,
        }
        return self.scope_query(
            "unit-ranges", scope="structure", **{**params, **overrides}
        )

    def test_statement_is_separate_approved_and_unique(self):
        for scope in ("draft", "statement"):
            self.add_scope(scope, "statement")
            self.stage(scope, 1)
            self.add_object(scope, f"{scope}-object")
            self.insert(
                "scope_statement",
                scope_id=scope,
                generation=1,
                component_id=f"{scope}-v1",
                name="synthetic statement",
                version="fixture/1",
                approval_ref="fixture-approval" if scope == "statement" else None,
                scriptural_basis_json='["Ps.3.1"]',
                native_ref_json=encoded(reference(scope, "statement.1")),
                object_id=f"{scope}-object",
                byte_start=3,
                byte_length=4,
                sha256=LOCATOR["range"]["sha256"],
                dependency_id=dependency(scope, revision(scope)),
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.publish("draft", 1)
        self.assertEqual(self.rows("SELECT * FROM active_scope_statement"), [])
        self.publish("statement", 1)
        self.db.execute(
            """UPDATE scope_statement SET approval_ref = 'fixture-approval',
            dependency_id = ? WHERE scope_id = 'draft'""",
            (dependency("draft-approved", revision("draft")),),
        )
        with self.assertRaises(sqlite3.IntegrityError):
            self.publish("draft", 1)
        self.assertEqual(
            self.rows("SELECT scope_id FROM active_scope_statement"), [("statement",)]
        )
