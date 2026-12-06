"""The same scoped-evidence and job fixtures as the TypeScript checks."""

import json
from pathlib import Path
import unittest

from css_preparation.validation import SchemaSubset
from css_shared import (
    assert_reader_mapping_basis,
    dependency_id,
    decode_positions,
    position_pages,
    extract_utf8_range,
    parse_reference,
    serialize_reference,
)

FIXTURE = json.loads(
    (
        Path(__file__).resolve().parents[1] / "conformance/scope-evidence.v1.json"
    ).read_text(encoding="utf-8")
)


class ScopeEvidenceTests(unittest.TestCase):
    def test_scoped_records_and_jobs(self):
        self.assertEqual(FIXTURE["fixture_version"], "scope-evidence-conformance/1")
        for group, schema in (
            ("records", "scope-evidence.v1.schema.json"),
            ("jobs", "maintenance/jobs.v2.schema.json"),
        ):
            validator = SchemaSubset(schema)
            for item in FIXTURE[group]:
                with self.subTest(item=item):
                    errors = validator.errors(item["name"], item["value"])
                    self.assertEqual(
                        not errors, item.get("schema_valid", item["valid"]), errors
                    )
                    if item["valid"]:
                        self.assertEqual(
                            json.loads(json.dumps(item["value"])), item["value"]
                        )

    def test_reader_links_preserve_native_identity_and_order(self):
        for item in FIXTURE["records"]:
            if item["name"] != "reader_mapping":
                continue
            if not item.get("schema_valid", item["valid"]):
                continue
            value = item["value"]
            if not item["valid"]:
                with self.assertRaises(ValueError):
                    assert_reader_mapping_basis(value)
                continue
            assert_reader_mapping_basis(value)
            targets = value["targets"]
            self.assertEqual(
                [parse_reference(serialize_reference(ref)) for ref in targets],
                targets,
            )

    def test_utf8_ranges(self):
        for item in FIXTURE["utf8"]:
            with self.subTest(item=item):
                args = (item["text"], item["offset"], item["length"])
                if "expected" in item:
                    self.assertEqual(extract_utf8_range(*args), item["expected"])
                else:
                    with self.assertRaises(ValueError):
                        extract_utf8_range(*args)

    def test_dependency_id(self):
        for item in FIXTURE["dependencies"]:
            self.assertEqual(dependency_id(item["basis"]), item["expected"])
        with self.assertRaises(ValueError):
            dependency_id({**FIXTURE["dependencies"][0]["basis"], "generation": 2})

    def test_direct_positions(self):
        fixture = json.loads(
            (
                Path(__file__).resolve().parents[1]
                / "conformance/direct-positions.v1.json"
            ).read_text(encoding="utf-8")
        )
        positions = tuple(tuple(item) for item in fixture["positions"])
        page = next(position_pages([*positions, positions[0]], 4))
        self.assertEqual(page.hex(), fixture["hex"])
        self.assertEqual(decode_positions(page, 3), positions)
        with self.assertRaises(ValueError):
            decode_positions(page + page, 6)
