"""Bounded changes and durable committed-only replay; no live publication."""

from dataclasses import replace
from copy import deepcopy
import unittest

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
