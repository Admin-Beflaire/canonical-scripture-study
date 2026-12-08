"""Candidate shard preparation from synthetic source-shaped STEPBible fixtures."""

from dataclasses import replace
import hashlib
import json
import unittest

from css_preparation.adapters.stepbible.direct_shards import (
    prepare_book,
    index_shard,
    read_shard,
    clean_book,
    split_shards,
    byte_positions,
    reference_records,
    index_book,
    prepare_shards,
    verify_byte_ranges,
)
from css_preparation.adapters.stepbible.direct_format import (
    HEADINGS,
    KEPT,
    inspect_component,
)
from css_preparation.adapters.stepbible.direct_keys import (
    key_pages,
    index_verses,
    extend_shard_index,
    merge_shard_indexes,
)
from css_shared.direct_positions import decode_positions, position_pages
from css_preparation.adapters.stepbible.prepare import book_verses, read_component
from css_preparation.prepare.reader_references import reader_catalogue
from css_preparation.validation import SCHEMAS
from css_preparation.prepare.records import RecordError
from css_preparation.indexes.direct_correction import (
    LocalOccurrences,
    affected_keys,
    replace_shard_pages,
)
import stepbible_fixture as fixture


def headed(source, extra=()):
    heading = [""] * 17
    for column, title in zip(KEPT[source], HEADINGS[source], strict=True):
        heading[column] = title
    rows = fixture.tahot_lines() if source == "tahot" else fixture.tagnt_lines()
    return [
        "Synthetic documentation; not source material.",
        "\tSynthetic rights notice",
        "\t".join(heading),
        *extra,
        *rows[len(fixture.HEADER) :],
    ]


def prepare(source, extra=()):
    component, raw = fixture.component(source, headed(source, extra))
    book = "Exo" if source == "tahot" else "Mat"
    return component, raw, prepare_book(raw, component, book)


def retained_lxx_fixture():
    heading = [""] * 17
    for column, title in zip(KEPT["lxx"], HEADINGS["lxx"], strict=True):
        heading[column] = title
    rows = fixture.lxx_lines()[len(fixture.HEADER) :]
    cells = rows[0].split("\t")
    cells[10] = "Lagarde: synthetic alternative reading with citation"
    rows[0] = "\t".join(cells)
    cells = rows[2].split("\t")
    cells[4] = "δέ="
    rows[2] = "\t".join(cells)
    rows.insert(
        3,
        fixture.row(
            "2Sa.1.1#04=L",
            "ἆ ()",
            "",
            "",
            "ἆ=",
            "Lagarde",
            "",
            "",
            "Lagarde synthetic citation",
            "Rahlfs operative; Swete operative",
        ),
    )
    # The retained phase-one format gives a verse missing from Rahlfs its
    # own reader reference when another row-stream edition supplies words.
    rows.insert(
        4,
        fixture.row(
            "2Sa.1.2#01=S",
            "λόγος ()",
            "",
            "",
            "",
            "Swete",
            "",
            "",
            "Swete 2Kgdms.1.2 w3",
        ),
    )
    catalogue_sha = hashlib.sha256(
        (SCHEMAS / "reader-references/nrsva-1.json").read_bytes()
    ).hexdigest()
    meta = {
        "book": "2Sam",
        "inputs": {"ra:2Sam": {"edition": "Rahlfs"}},
        "reader_map": {
            "catalogue": {"version": "nrsva/1", "sha256": catalogue_sha},
            "ranges": [
                {
                    "first": "2Sam.1.1",
                    "last": "2Sam.1.1",
                    "stream_keys": ["ra:2Sam"],
                    "evidence": "synthetic checked range",
                }
            ],
            "links": [
                {
                    "stream_key": "ra:2Sam",
                    "reader_ref": "2Sam.1.3",
                    "role": "numbered_text",
                    "status": "composite",
                    "evidence": "synthetic checked exception",
                    "spans": [
                        {"native_ref": "2Sam.1.1"},
                        {"native_ref": "2Sam.1.3"},
                    ],
                },
                {
                    "stream_key": "ra:2Sam",
                    "reader_ref": "2Sam.1.2",
                    "role": "numbered_text",
                    "status": "missing",
                    "evidence": "synthetic checked absence",
                    "spans": [],
                    "reason": "No native base wording here",
                },
            ],
        },
    }
    component, raw, storage = fixture.lxx_component(
        [
            "# metadata\t" + json.dumps(meta),
            "\tSynthetic attribution",
            "\t".join(heading),
            *rows,
        ]
    )
    return component, raw, storage


class DirectPreparationTests(unittest.TestCase):
    def test_hebrew_retains_word_rows_and_verified_mapped_ranges(self):
        component, raw, result = prepare("tahot")
        self.assertEqual(len(result.shards), 1)
        shard = result.shards[0]
        header = shard.body[: shard.header_length]
        self.assertEqual(hashlib.sha256(header).hexdigest(), shard.header_digest)
        self.assertEqual(hashlib.sha256(shard.body).hexdigest(), shard.sha256)
        self.assertEqual(json.loads(header[2:])["revision"], component.revision_id)
        self.assertIn(b"Synthetic rights notice", result.documentation)
        retained = shard.body[shard.header_length :].decode().splitlines()
        self.assertEqual(
            retained[0].split("\t"),
            ["Exo.1.1#01=L", "אָ/בֹג", "a.bog", "H9002/{H1234}", "HC/Ncmsa", "", "", ""],
        )
        self.assertEqual(len(retained), len(read_component(raw, component)))
        self.assertNotIn("and/ synthetic", shard.body.decode())
        catalogue, book = reader_catalogue("Exo")
        marker = f"{book['book_id']}.1.2"
        native = next(
            r
            for r in result.locators
            if r.scheme == component.coordinate_version and r.reference_key == "Exo.1.3"
        )
        mapped = next(
            r
            for r in result.locators
            if r.scheme == catalogue["reader_scheme_version"]
            and r.reference_key == marker
        )
        self.assertEqual(
            (mapped.byte_start, mapped.byte_length),
            (native.byte_start, native.byte_length),
        )
        self.assertEqual(mapped.native_identity, "Exo.1.3")
        for locator in result.locators:
            part = shard.body[
                locator.byte_start : locator.byte_start + locator.byte_length
            ]
            self.assertEqual(hashlib.sha256(part).hexdigest(), locator.sha256)
            self.assertTrue(part.endswith(b"\n"))
        aramaic = next(p for p in result.keys if p.key == "H66667")
        self.assertEqual(aramaic.language, "aramaic")
        self.assertEqual(decode_positions(aramaic.positions, 1), ((5, 1, 2, 0, 0),))
        self.assertNotEqual(result.unresolved_reader_refs, ())  # partial fixture
        broken = replace(shard, body=shard.body + b"x")
        with self.assertRaises(RecordError):
            verify_byte_ranges(replace(result, shards=(broken,)))

    def test_greek_indexes_all_source_rows_without_changing_base_wording(self):
        component, raw, result = prepare("tagnt")
        shard = result.shards[0]
        body = shard.body[shard.header_length :].decode()
        self.assertIn("Mat.1.1#02=K\tδεζ (dez)", body)
        self.assertIn("Mat.1.4#01=K\tλμν (lmn)", body)
        self.assertNotIn("\tfirst\t", body)
        native = next(
            p
            for p in result.locators
            if p.scheme == component.coordinate_version and p.reference_key == "Mat.1.4"
        )
        self.assertEqual(native.coverage_state, "partial")
        self.assertGreater(native.byte_length, 0)
        lemmas = {p.key: p for p in result.keys if p.family == "lemma"}
        self.assertEqual(
            decode_positions(lemmas["G2222"].positions, 1), ((1, 0, 1, 0, 0),)
        )
        self.assertEqual(
            decode_positions(lemmas["G4444"].positions, 1), ((5, 2, 0, 0, 0),)
        )
        self.assertEqual(
            decode_positions(lemmas["G2532"].positions, 1), ((2, 0, 2, 0, 0),)
        )
        self.assertEqual(lemmas["G2532"].positions, lemmas["G1473"].positions)
        verses = book_verses(read_component(raw, component), component, "Mat")
        pages, _ = key_pages(verses, component, page_hits=1)
        self.assertTrue(all(len(p.positions) == 20 and p.hit_count == 1 for p in pages))

    def test_title_and_numbered_text_keep_distinct_mapped_ranges(self):
        lines = headed("tahot")[:3] + [
            fixture.row("Psa.3.0(3.1)#01=L", "אָב", "ab", "", "{H1234}", "HNcmsa"),
            fixture.row("Psa.3.1(3.2)#01=L", "גַד", "gad", "", "{H3333}", "HNcmsa"),
        ]
        component, raw = fixture.component("tahot", lines)
        result = prepare_book(raw, component, "Psa")
        catalogue, book = reader_catalogue("Psa")
        ref = f"{book['book_id']}.3.1"
        pieces = [
            row
            for row in result.locators
            if row.scheme == catalogue["reader_scheme_version"]
            and row.reference_key == ref
        ]
        self.assertEqual(
            [(row.reader_role, row.native_identity, row.piece) for row in pieces],
            [("superscription", "Psa.3.1", 0), ("numbered_text", "Psa.3.2", 1)],
        )
        self.assertLess(pieces[0].byte_start, pieces[1].byte_start)

        # The retained Odes plan maps title 5.0 and first wording 5.9
        # to a single reader anchor. The approved extension has no 5.1.
        heading = [""] * 17
        for column, title in zip(KEPT["lxx"], HEADINGS["lxx"], strict=True):
            heading[column] = title
        meta = {
            "book": "Odes",
            "inputs": {"ra:Odes": {"edition": "Rahlfs"}},
            "reader_map": {
                "catalogue": {
                    "version": "nrsva/1",
                    "sha256": hashlib.sha256(
                        (SCHEMAS / "reader-references/nrsva-1.json").read_bytes()
                    ).hexdigest(),
                },
                "ranges": [],
                "links": [
                    {
                        "stream_key": "ra:Odes",
                        "reader_ref": "Odes.5.9",
                        "role": "numbered_text",
                        "status": "composite",
                        "evidence": "synthetic checked title and wording",
                        "spans": [
                            {"native_ref": "Odes.5.0"},
                            {"native_ref": "Odes.5.9"},
                        ],
                    }
                ],
            },
        }
        component, raw, storage = fixture.lxx_component(
            [
                "# metadata\t" + json.dumps(meta),
                "\tSynthetic attribution",
                "\t".join(heading),
                fixture.row(
                    "Ode.5.9(5.0)#01=R", "ᾠδή ()", "", "", "", "Rahlfs"
                ),
                fixture.row(
                    "Ode.5.9#01=R", "λόγος ()", "", "", "", "Rahlfs"
                ),
            ]
        )
        result = prepare_book(raw, component.with_storage(storage), "Ode")
        pieces = [
            row
            for row in result.locators
            if row.scheme == "nrsva/1" and row.reference_key == "Odes.5.9"
        ]
        self.assertEqual(
            [(row.reader_role, row.native_identity, row.piece) for row in pieces],
            [("superscription", "Ode.5.0", 0), ("numbered_text", "Ode.5.9", 1)],
        )

    def test_two_tokens_in_one_row_keep_distinct_positions(self):
        lines = headed("tahot")[:3] + [
            fixture.row(
                "Exo.1.1#01=L",
                "אָב//גַד",
                "ab gad",
                "",
                "{H1234}//{H3333}",
                "HNcmsa//Ncmsa",
            )
        ]
        component, raw = fixture.component("tahot", lines)
        result = prepare_book(raw, component, "Exo")
        keys = {p.key: p for p in result.keys if p.family == "lemma"}
        self.assertEqual(
            decode_positions(keys["H1234"].positions, 1), ((0, 0, 0, 0, 0),)
        )
        self.assertEqual(
            decode_positions(keys["H3333"].positions, 1), ((1, 0, 0, 0, 1),)
        )

    def test_index_shards_independently_and_reuse_local_coordinates(self):
        rows = headed("tahot")[:3] + [
            fixture.row("Exo.1.1#01=L", "אָב", "ab", "", "{H1234}", "HNcmsa"),
            fixture.row("Exo.2.1#01=L", "גַד", "gad", "", "{H3333}", "HNcmsa"),
        ]
        component, raw = fixture.component("tahot", rows)
        cleaned = clean_book(inspect_component(raw, component), component, "Exo")
        sharded = split_shards(cleaned, component)
        self.assertEqual(sharded, prepare_shards(raw, component, "Exo"))
        analyses = tuple(
            index_shard(shard, component, "Exo") for shard in sharded.shards
        )
        result = index_book(sharded, component, indexes=analyses)
        shard = sharded.shards[0]
        verses = read_shard(shard, component, "Exo")
        word = index_verses(verses, component, families={"word"})
        other = index_verses(verses, component, families={"form", "lemma", "grammar"})
        self.assertEqual(extend_shard_index(word, other), analyses[0].keys)
        self.assertEqual(
            reference_records(shard, verses, component, "Exo", byte_positions(shard)),
            analyses[0].locators,
        )
        first, second = (item.keys for item in analyses)
        with self.assertRaises(RecordError):
            index_book(sharded, component, indexes=analyses[::-1])
        self.assertEqual(second.hits[("lemma", "hebrew", "H3333")], [(0, 0, 0, 0, 0)])
        pages, missing = merge_shard_indexes((first, second))
        self.assertEqual((pages, missing), (result.keys, result.missing_analyses))
        # A previous shard gains one token; the second shard's local analysis
        # is reused and only its book-wide position moves.
        shifted, _ = merge_shard_indexes((replace(first, word_count=2), second))
        page = next(item for item in shifted if item.key == "H3333")
        self.assertEqual(decode_positions(page.positions, 1), ((2, 1, 0, 0, 0),))
        # Non-contiguous chapter runs occur in the retained LXX Proverbs
        # inventory. The same sharder must not move any source rows.
        reordered = replace(
            cleaned,
            verses=(
                *cleaned.verses,
                (
                    "Exo.1.2",
                    cleaned.verses[0][1].replace(b"Exo.1.1#", b"Exo.1.2#"),
                ),
            ),
        )
        runs = split_shards(reordered, component)
        self.assertEqual(
            [shard.chapter for shard in runs.shards],
            ["Exo.1", "Exo.2", "Exo.1~2"],
        )
        restored = index_book(runs, component)
        self.assertEqual(
            [
                item.native_identity
                for item in restored.locators
                if item.reader_role == "native"
            ],
            ["Exo.1.1", "Exo.2.1", "Exo.1.2"],
        )

    def test_correction_only_replaces_changed_key_pages(self):
        removed = ("lemma", "hebrew", "H1234")
        added = ("lemma", "hebrew", "H3333")
        later = ("lemma", "hebrew", "H6667")
        old = LocalOccurrences(1, 1, {removed: [(0, 0, 0, 0, 0)]})
        new = LocalOccurrences(1, 1, {added: [(0, 0, 0, 0, 0)]})
        previous = {
            removed: tuple(position_pages([(3, 2, 0, 0, 0)], 4096)),
            added: (),
            later: tuple(position_pages([(4, 3, 0, 0, 0)], 4096)),
        }
        self.assertEqual(affected_keys(old, new), {removed, added})
        self.assertEqual(
            replace_shard_pages(previous, old, old, word_start=3, native_start=2),
            (),
        )
        changes = replace_shard_pages(previous, old, new, word_start=3, native_start=2)
        self.assertEqual({change.key for change in changes}, {removed, added})
        self.assertFalse(
            next(change.replacement for change in changes if change.key == removed)
        )
        changed_count = replace(new, word_count=2)
        shifted = replace_shard_pages(
            previous, old, changed_count, word_start=3, native_start=2
        )
        page = next(change.replacement[0] for change in shifted if change.key == later)
        self.assertEqual(decode_positions(page, 1), ((5, 3, 0, 0, 0),))
        with self.assertRaises(RecordError):
            replace_shard_pages({added: ()}, old, new, word_start=3, native_start=2)

    def test_retained_lxx_columns_keep_edition_places_kaige_and_note(self):
        component, raw, storage = retained_lxx_fixture()
        result = prepare_book(raw, component.with_storage(storage), "2Sa")
        shard = result.shards[0]
        self.assertIn(b"Lagarde 2Kgdms.1.1 pdf p319 l1", shard.body)
        self.assertIn(b"Rahlfs operative", shard.body)
        lemmas = {p.key for p in result.keys if p.family == "lemma"}
        self.assertTrue({"δέ", "ἆ", "G2532"} <= lemmas)
        self.assertNotIn("G1161", lemmas)
        variant = next(p for p in result.keys if p.family == "word" and p.key == "δε")
        self.assertEqual(decode_positions(variant.positions, 1), ((2, 0, 2, 0, 0),))
        mapped = [row for row in result.locators if row.reference_key == "2Sam.1.3"]
        self.assertEqual(
            [row.native_identity for row in mapped], ["2Sa.1.1", "2Sa.1.3"]
        )
        self.assertTrue(all(row.mapping_state == "composite" for row in mapped))
        self.assertEqual(result.reader_gaps[0].state, "missing")
        alternative = next(
            row
            for row in result.locators
            if row.scheme == "nrsva/1" and row.reference_key == "2Sam.1.2"
        )
        self.assertEqual(alternative.coverage_state, "partial")
        self.assertEqual(alternative.native_identity, "2Sa.1.2")
        self.assertIn(
            "λόγος".encode(),
            shard.body[
                alternative.byte_start : alternative.byte_start
                + alternative.byte_length
            ],
        )
        self.assertNotIn("2Sam.1.2", result.unresolved_reader_refs)
        self.assertIn(b"synthetic alternative reading with citation", shard.body)
        self.assertTrue(
            any(note["kind"] == "edition_note" for note in result.notes["2Sa.1.1"])
        )

    def test_summary_notes_remain_attributed_and_unknown_data_fails(self):
        _, _, result = prepare(
            "tahot",
            (
                "# Exo.1.1\tduplicate wording",
                "#_Translation\ttranslation summary",
                "#_Word+Grammar\tduplicate grammar",
                "#_Significant variant\tK= וָזז (synthetic)\tunique summary note",
            ),
        )
        self.assertEqual(len(result.supplemental_notes), 2)
        duplicate, unique = result.supplemental_notes
        self.assertTrue(duplicate.matches_retained_cell)
        self.assertFalse(unique.matches_retained_cell)
        self.assertEqual(unique.note.column, 2)
        self.assertEqual(unique.native_refs, ("Exo.1.1",))
        self.assertNotIn("translation summary", result.shards[0].body.decode())
        for extra in (("unknown data line",), ("Eng (Heb) Ref & Type\twrong",)):
            with self.subTest(extra=extra), self.assertRaises(RecordError):
                prepare("tahot", extra)
        component, raw, _ = prepare("tahot")
        with self.assertRaises(RecordError):
            prepare_book(raw + b"x", component, "Exo")


if __name__ == "__main__":
    unittest.main()
