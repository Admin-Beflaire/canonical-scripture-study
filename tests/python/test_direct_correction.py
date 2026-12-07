"""Bounded changes and durable committed-only replay; no live publication."""

from dataclasses import replace
from copy import deepcopy
import unittest
from unittest.mock import patch

from css_preparation.adapters.stepbible.direct_candidate import candidate_from_book
from css_preparation.adapters.stepbible.direct_correction import prepare_correction
from css_preparation.adapters.stepbible.direct_format import clean_row
from css_preparation.adapters.stepbible.direct_shards import (
    METHOD,
    index_book,
    index_shard,
    prepare_shards,
)
from css_preparation.prepare.direct import ScopeInput
from test_direct_preparation import headed
import stepbible_fixture as text_fixture

from css_preparation.executor.direct_correction import (
    PublicationIntent,
    PublicationOutcome,
    correction_batch,
    replay_corrections,
)
from css_preparation.prepare.records import RecordError
import test_scope_candidate as fixture


class DirectCorrectionTest(unittest.TestCase):
    def test_only_affected_records_and_proven_committed_suffix(self):
        model = fixture.ScopeCandidateTests()
        model.setUp()
        self.addCleanup(model.doCleanups)
        old = model.candidate
        rows = deepcopy(old.records)
        rows["passage"][0]["mapping_basis"] = "corrected mapping"
        new = replace(old, expected_scope_basis=old.basis, records=rows)
        batch = correction_batch(old, new, max_records=2)
        self.assertEqual(
            {row.table for row in batch.changes}, {"scope_generation", "passage"}
        )
        self.assertFalse(batch.objects)
        with self.assertRaises(RecordError):
            correction_batch(old, new, max_records=1)
        intent = PublicationIntent(
            "text", "one", "a" * 64, batch.digest, old.basis, new.basis
        )
        rejected = replace(intent, attempt_id="two", expected_basis=new.basis)
        outcomes = {
            "one": PublicationOutcome(intent.digest, "committed", new.basis),
            "two": PublicationOutcome(rejected.digest, "rejected", None),
        }
        calls = []

        def apply(item, basis):
            calls.append(item.attempt_id)
            self.assertEqual(basis, item.expected_basis)
            return item.resulting_basis

        result = replay_corrections(
            old.basis, (intent, rejected), outcomes, apply, scope_id="text"
        )
        self.assertEqual((result, calls), (new.basis, ["one"]))
        replay_corrections(
            new.basis, (intent, rejected), outcomes, apply, scope_id="text"
        )
        self.assertEqual(calls, ["one"])
        with self.assertRaises(RecordError):
            replay_corrections(
                old.basis,
                (intent, rejected),
                {"one": outcomes["one"]},
                apply,
                scope_id="text",
            )
        self.assertEqual(calls, ["one"])

    def test_note_and_word_corrections_only_reanalyse_the_changed_shard(self):
        rows = headed("tahot")[:3] + [
            text_fixture.row(
                "Exo.1.1#01=Q(K)",
                "אָב",
                "ab",
                "",
                "{H1234}",
                "HNcmsa",
                "",
                "K= אָב (synthetic)",
            ),
            text_fixture.row("Exo.1.2#01=L", "גַד", "gad", "", "{H3333}", "HNcmsa"),
            text_fixture.row("Exo.2.1#01=L", "נֶס", "nes", "", "{H5555}", "HNcmsa"),
        ]
        component, raw = text_fixture.component("tahot", rows)
        sharded = prepare_shards(raw, component, "Exo")
        indexes = tuple(
            index_shard(shard, component, "Exo") for shard in sharded.shards
        )
        book = index_book(sharded, component, indexes=indexes)
        source = ScopeInput(
            "text",
            1,
            "text-v1",
            component.revision_id,
            component.coordinate_version,
            METHOD,
            "a" * 64,
            None,
        )
        old = candidate_from_book(book, component, source)
        source = replace(source, expected_basis=old.basis)
        shard = book.shards[0]
        body = shard.body[shard.header_length :]
        changed_note = body.replace(b"(synthetic)", b"(longer synthetic note)")
        self.assertNotEqual(body, changed_note)
        changed_word = changed_note.replace(b"H1234", b"H2222")
        extra = clean_row(
            text_fixture.row(
                "Exo.1.1#02=L", "גַד", "gad", "", "{H3333}", "HNcmsa"
            ),
            "tahot",
        )
        first, rest = changed_note.split(b"\n", 1)
        added_word = first + b"\n" + extra + rest
        for revised in (changed_note, changed_word, added_word):
            with patch(
                "css_preparation.adapters.stepbible.direct_correction.index_shard",
                wraps=index_shard,
            ) as analyse:
                result = prepare_correction(
                    book,
                    indexes,
                    component,
                    source,
                    chapter=shard.chapter,
                    expected_sha256=shard.sha256,
                    body=revised,
                    max_records=100,
                )
            self.assertEqual(analyse.call_count, 1)
            self.assertIs(result.indexes[1], indexes[1])
            self.assertIs(result.book.shards[1], book.shards[1])
            rebuilt = index_book(replace(sharded, shards=result.book.shards), component)
            expected = candidate_from_book(rebuilt, component, source)
            self.assertEqual(result.candidate.basis, expected.basis)
            changed_keys = {
                (change.previous or change.replacement)["key"]
                for change in result.batch.changes
                if change.table == "exact_key"
            }
            if revised == changed_note:
                self.assertEqual(changed_keys, set())
            elif revised == changed_word:
                self.assertEqual(changed_keys, {"H1234", "H2222"})
            else:
                self.assertIn("H5555", changed_keys)  # later absolute position shifts
            self.assertEqual(
                set(result.payload()["blobs"]),
                {item["id"] for item in result.batch.objects},
            )
            self.assertFalse(
                any(
                    change.table == "passage"
                    and (change.previous or change.replacement)["reference_key"]
                    == "Exo.2.1"
                    for change in result.batch.changes
                )
            )
        with self.assertRaises(RecordError):
            prepare_correction(
                book,
                indexes,
                component,
                replace(source, expected_basis="b" * 64),
                chapter=shard.chapter,
                expected_sha256=shard.sha256,
                body=changed_note,
                max_records=100,
            )
