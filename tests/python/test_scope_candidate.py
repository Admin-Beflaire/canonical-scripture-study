"""Stage and resume an inactive generation on the real target SQL schema."""

from copy import deepcopy
from dataclasses import replace
from hashlib import sha256
import sqlite3
import unittest
from unittest.mock import patch

from css_preparation.adapters.stepbible.direct_checkpoints import save_shards
from css_preparation.adapters.stepbible.direct_shards import ChapterShard, ShardedBook
from css_preparation.executor.scope_candidate import (
    ScopeCandidate,
    stage_candidate,
    verify_candidate,
    verify_saved_objects,
    verify_saved_records,
)
from css_preparation.prepare.direct import DirectBuilder, ScopeInput
from css_preparation.prepare.records import RecordError, decoded
from css_preparation.validate.direct import check_position_pages, check_ranges
from css_shared import position_pages
import test_active_scope_schema as schema
from test_active_scope_schema import BASIS, dependency, reference


class Storage:
    """Use the target migration fixture and the runner's storage interface."""

    def __init__(self, db):
        self.db = db
        self.db.row_factory = sqlite3.Row
        self.blobs = {}
        self.writes = 0

    def select(self, sql, params):
        return decoded(self.db.execute(sql, params).fetchall())

    def write_rows(self, statements):
        with self.db:
            for sql, params in statements:
                self.db.execute(sql, params)
        self.writes += 1

    def put_blob(self, key, data):
        if self.blobs.setdefault(key, data) != data:
            raise RecordError("Immutable object differs")

    def read_blob(self, key):
        return self.blobs[key]


class ScopeCandidateTests(unittest.TestCase):
    def setUp(self):
        fixture = schema.ActiveScopeSchemaTests()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        self.storage = Storage(fixture.db)
        self.db = fixture.db
        data = "# synthetic\nאב\n".encode()
        digest = sha256(data).hexdigest()
        header = b"# synthetic\n"
        word = data[len(header) :]
        namespace = {
            "family": "word",
            "language": "grc",
            "method_version": "synthetic/1",
        }
        candidate = ScopeCandidate(
            expected_scope_basis=None,
            generation={
                "scope_id": "text",
                "generation": 1,
                "component_id": "text-v1",
                "reader_scheme_version": BASIS["reader_scheme_version"],
                "coordinate_version": BASIS["coordinate_version"],
                "format": BASIS["format"],
                "capabilities_json": ["reference", "word_exact"],
                "coverage_json": {
                    "exact_keys": [
                        {
                            **namespace,
                            "component_ids": ["text-v1"],
                            "state": "available",
                        }
                    ]
                },
                "coverage_state": "available",
            },
            objects=(
                {
                    "id": "staged-object",
                    "scope_id": "text",
                    "component_id": "text-v1",
                    "object_key": f"direct/{digest}/words.tsv",
                    "byte_count": len(data),
                    "sha256": digest,
                    "format": BASIS["format"],
                    "input_method_digest": digest,
                    "header_length": len(header),
                    "header_digest": sha256(header).hexdigest(),
                    "state": "available",
                },
            ),
            blobs={"staged-object": data},
            records={
                "passage": (
                    {
                        "scope_id": "text",
                        "generation": 1,
                        "component_id": "text-v1",
                        "scheme": BASIS["reader_scheme_version"],
                        "reference_key": "Ps.3.1",
                        "role": "word_lines",
                        "piece": 0,
                        "reference_ordinal": 1,
                        "native_order": 1,
                        "native_ref_json": reference("text", "Ps.3.1"),
                        "mapping_state": "exact",
                        "mapping_basis": "fixture",
                        "coverage_state": "available",
                        "object_id": "staged-object",
                        "byte_start": len(header),
                        "byte_length": len(word),
                        "sha256": sha256(word).hexdigest(),
                        "dependency_id": dependency("passage"),
                    },
                ),
                "exact_key": (
                    {
                        "scope_id": "text",
                        "generation": 1,
                        "component_id": "text-v1",
                        **namespace,
                        "key": "אב",
                        "ordinal": 0,
                        "kind": "positions",
                        "coverage_state": "available",
                        "positions": next(position_pages([(0, 0, 0, 0, 0)], 1)),
                        "hit_count": 1,
                        "dependency_id": dependency("positions"),
                    },
                ),
            },
        )
        self.candidate = candidate

    def test_inactive_stage_resume_and_quality_readback(self):
        result = stage_candidate(self.candidate, self.storage, lambda: None)
        self.assertEqual(result, self.candidate.basis)
        self.assertEqual(self.storage.select("SELECT * FROM active_passage", []), [])
        writes = self.storage.writes
        stage_candidate(self.candidate, self.storage, lambda: None)
        self.assertEqual(self.storage.writes, writes)
        verify_saved_records(self.candidate, self.storage)
        verify_saved_objects(self.candidate, self.storage)
        check_ranges(self.candidate)
        check_position_pages(self.candidate)
        self.db.execute("DELETE FROM exact_key")
        with self.assertRaises(RecordError):
            verify_candidate(self.candidate, self.storage)
        stage_candidate(self.candidate, self.storage, lambda: None)
        verify_candidate(self.candidate, self.storage)
        key = self.candidate.objects[0]["object_key"]
        self.storage.blobs[key] += b"corrupt"
        with self.assertRaises(RecordError):
            verify_candidate(self.candidate, self.storage)

    def test_stale_basis_and_deleted_object_are_refused(self):
        with self.assertRaises(RecordError):
            stage_candidate(
                replace(self.candidate, expected_scope_basis="a" * 64),
                self.storage,
                lambda: None,
            )
        stage_candidate(self.candidate, self.storage, lambda: None)
        self.db.execute("UPDATE object SET state = 'deleting'")
        with self.assertRaises(RecordError):
            stage_candidate(self.candidate, self.storage, lambda: None)
        self.assertEqual(self.storage.select("SELECT * FROM active_passage", []), [])

        source = ScopeInput(
            "text",
            1,
            "text-v1",
            schema.REVISION,
            BASIS["coordinate_version"],
            BASIS["format"],
            "a" * 64,
            None,
        )
        original = self.candidate.objects[0]
        data = self.candidate.blobs[original["id"]]
        header = original["header_length"]
        shard = ChapterShard(
            "Ps.3",
            original["object_key"],
            data,
            original["sha256"],
            header,
            original["header_digest"],
        )
        book = ShardedBook(schema.REVISION, "Ps", b"", (shard,), (), {})
        builder = DirectBuilder(source, self.storage)
        base = builder.object(data, header_length=header)
        row = builder.objects[base]
        self.db.execute(
            f"INSERT INTO object ({', '.join(row)}) VALUES ({', '.join('?' for _ in row)})",
            tuple(row.values()),
        )
        key = row["object_key"]
        self.storage.put_blob(key, data)
        with patch.object(self.storage, "put_blob", wraps=self.storage.put_blob) as put:
            save_shards(book, source, self.storage, lambda: None)
            put.assert_not_called()

            # Simulate deletion after the registration read, before R2 readback.
            def deleted(_key):
                self.db.execute(
                    "UPDATE object SET state = 'deleting' WHERE id = ?", (base,)
                )
                del self.storage.blobs[key]
                raise KeyError(key)

            with patch.object(self.storage, "read_blob", side_effect=deleted):
                with self.assertRaises(RecordError):
                    save_shards(book, source, self.storage, lambda: None)
            put.assert_not_called()
        builder = DirectBuilder(source, self.storage)
        fallback = builder.object(data, header_length=header)
        self.assertNotEqual(base, fallback)
        row = builder.objects[fallback]
        self.db.execute(
            f"INSERT INTO object ({', '.join(row)}) VALUES ({', '.join('?' for _ in row)})",
            tuple(row.values()),
        )
        self.db.execute(
            "UPDATE object SET state = 'deleting' WHERE id = ?", (fallback,)
        )
        with patch.object(self.storage, "put_blob", wraps=self.storage.put_blob) as put:
            with self.assertRaises(RecordError):
                save_shards(book, source, self.storage, lambda: None)
            put.assert_not_called()

    def test_changed_rows_are_not_reused(self):
        stage_candidate(self.candidate, self.storage, lambda: None)
        rows = deepcopy(self.candidate.records)
        rows["passage"][0]["mapping_basis"] = "different"
        with self.assertRaises(RecordError):
            stage_candidate(
                replace(self.candidate, records=rows), self.storage, lambda: None
            )

    def test_quality_checks_can_refuse_a_self_consistent_bad_candidate(self):
        rows = deepcopy(self.candidate.records)
        rows["passage"][0]["byte_start"] += 1
        with self.assertRaises(RecordError):
            check_ranges(replace(self.candidate, records=rows))
        rows = deepcopy(self.candidate.records)
        rows["exact_key"][0]["hit_count"] += 1
        with self.assertRaises(RecordError):
            check_position_pages(replace(self.candidate, records=rows))
