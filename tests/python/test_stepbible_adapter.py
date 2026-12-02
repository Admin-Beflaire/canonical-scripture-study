"""DP-05a: STEPBible tagged-text adapter, recipes and runner gate (synthetic files only)."""

from dataclasses import replace
import hashlib
import json
from pathlib import Path
import unittest
from unittest import mock

from css_preparation.adapters.stepbible import BookRecipe, DECLARATION
from css_preparation.adapters.stepbible.fetch import ComponentFetch
from css_preparation.adapters.stepbible.recipes import fetch_recipe
from css_preparation.adapters.stepbible.format import (
    FormatError,
    join_forms,
    native_form,
    read_words,
)
from css_preparation.adapters.stepbible.prepare import (
    MAX_STATEMENTS,
    book_text,
    book_verses,
    prepare_unit,
    read_component,
)
from css_preparation.adapters.stepbible.recipes import (
    admission_record,
    MAX_PREPARE_UNITS,
    MAX_VERSES,
    dumps,
)
from css_preparation.adapters.stepbible.rules import RULES
from css_preparation.adapters.stepbible.source import BOOK_STRIDE
from css_preparation.contracts import contract_errors
from css_preparation.prepare.evidence import NativeText
from css_preparation.prepare.records import RecordError
from css_preparation.runner.recipes import RECIPES, Recipe, load_recipes
from runner_doubles import (
    LoopbackApi,
    control_client_for,
    dispatched_control,
    run_recipe_unit,
    storage_for,
)
import stepbible_fixture as fixture

ROOT = Path(__file__).resolve().parents[2]
WIRE = json.loads(
    (ROOT / "tests/conformance/dp04-control-wire.v1.json").read_text(encoding="utf-8")
)
RUN_ID = "987654321"


def _book_recipe_files():
    """STEPBible text and reader recipes; lookup recipes read these and are not book recipes."""
    return [
        path
        for path in sorted((ROOT / "collection/recipes").glob("stepbible-t*.json"))
        if not path.stem.endswith("-lookup")
    ]


class FormatTest(unittest.TestCase):
    def test_reads_only_word_rows_with_native_references(self):
        words = list(read_words(fixture.tahot_lines(), "hebrew"))
        self.assertEqual(
            [(w.unit_id, w.reference, w.number, w.text_type) for w in words][3:6],
            [
                ("Exo.1.1", "Exo.1.1", 4, "L"),
                ("Exo.1.3", "Exo.1.2", 1, "X"),
                ("Exo.1.3", "Exo.1.2", 2, "Q(K)"),
            ],
        )
        self.assertEqual(
            native_form(words[0], "hebrew"), "אָבֹג"
        )  # morpheme separators are not wording
        self.assertEqual(native_form(words[3], "hebrew"), "חַט׃ פ")
        greek = list(read_words(fixture.tagnt_lines(), "greek"))
        self.assertEqual(native_form(greek[2], "greek"), "κἀγώ,")
        self.assertEqual(
            [w.unit_id for w in greek], ["Mat.1.1"] * 4 + ["Mat.1.3", "Mat.1.4"]
        )

    def test_malformed_word_rows_stop_the_read(self):
        for bad in (
            "Exo.1.1#01=L\tonly three\tcells",
            "Exo.1.1=L" + "\tx" * 16,
            "Exo.1.1[1.2]#01=L" + "\tx" * 16,
        ):
            with self.subTest(bad=bad), self.assertRaises(FormatError):
                list(read_words([bad], "hebrew"))
        with self.assertRaises(FormatError):
            native_form(
                next(
                    read_words(
                        [fixture.row("Mat.1.1#01=N", "no transliteration")], "greek"
                    )
                ),
                "greek",
            )

    def test_join_keeps_maqaf_words_together(self):
        self.assertEqual(
            join_forms(["אָבֹג", "דֶה־", "וָז", "", "חַט׃"], "hebrew"),
            ("אָבֹג דֶה־וָז חַט׃", ((0, 5), (6, 10), (10, 13), (13, 13), (14, 18))),
        )
        self.assertEqual(join_forms(["αβ", "γδ"], "greek")[0], "αβ γδ")


class PrepareTest(unittest.TestCase):
    def test_hebrew_unit_marks_readings_and_indexes_words(self):
        component, raw = fixture.component("tahot")
        records = prepare_unit(raw, component, "Exo", ["Exo.1.1", "Exo.1.3"])
        spans = {row["label"]: row for row in records.rows("native_span")}
        self.assertEqual(spans["Exo 1:1"]["reading_kind"], "extracted")
        self.assertEqual(
            spans["Exo 1:3"]["basis_json"]["english_references"], ["Exo.1.2"]
        )
        self.assertEqual(spans["Exo 1:3 word 1"]["reading_kind"], "reconstructed")
        self.assertEqual(
            spans["Exo 1:1 word 3"]["basis_json"]["reading"], "Qere (read) form"
        )
        notes = {
            row["span_id"].rsplit("#", 1)[1]: row["details_json"]["words"]
            for row in records.rows("annotation")
        }
        self.assertEqual(
            notes["Exo.1.1"],
            [{"row": 3, "type": "Q(K)", "spelling_variants": "K= וָזז (synthetic)"}],
        )
        self.assertEqual(
            notes["Exo.1.3"],
            [
                {"row": 1, "type": "X"},
                {
                    "row": 2,
                    "type": "Q(K)",
                    "word": "",
                    "meaning_variants": "K= לְמ (synthetic)",
                },
            ],
        )
        self.assertEqual(
            {row["state"] for row in records.rows("coverage")}, {"available"}
        )
        self.assertEqual(
            {row["capability"] for row in records.rows("coverage")},
            {
                "source_context",
                "word_exact",
                "form_exact",
                "lemma_exact",
                "grammar_exact",
            },
        )
        # Exodus is book 2: its linear order starts after Genesis's whole range.
        segments = sorted(row["start_order"] for row in records.rows("span_segment"))
        self.assertEqual(segments[0], BOOK_STRIDE)
        postings = self._postings(records, "word_index")
        lemmas = {
            row["search_key"] for row in postings if row["lookup_kind"] == "lemma"
        }
        self.assertEqual(
            lemmas,
            {
                "lemma:H9002",
                "lemma:H1234",
                "lemma:H2222",
                "lemma:H3333",
                "lemma:H4444",
                "lemma:H5555",
                "lemma:H66667",
            },
        )
        grammar = {
            row["search_key"] for row in postings if row["lookup_kind"] == "grammar"
        }
        self.assertIn("grammar:aramaic:Ncmsa", grammar)
        self.assertIn("grammar:hebrew:C", grammar)
        # Paragraph markers and punctuation are wording but not search tokens.
        source_keys = {
            row["search_key"] for row in self._postings(records, "source_search")
        }
        self.assertEqual(len(source_keys), 6)
        self.assertFalse(source_keys & {"פ", "׃", "־"})
        self.assertLessEqual(len(records.statements()), MAX_STATEMENTS)

    def test_greek_unit_keeps_na28_words_and_annotates_the_rest(self):
        component, raw = fixture.component("tagnt")
        records = prepare_unit(raw, component, "Mat", ["Mat.1.1", "Mat.1.3", "Mat.1.4"])
        text = book_text(
            book_verses(read_component(raw, component), component, "Mat"),
            component,
            "Mat",
        )
        self.assertEqual(
            dict(text.units),
            {"Mat.1.1": "Αβγ κἀγώ, δι᾽", "Mat.1.3": "ηθι.", "Mat.1.4": ""},
        )
        spans = {row["label"]: row for row in records.rows("native_span")}
        self.assertEqual(spans["Mat 1:4"]["reading_kind"], "gap")
        notes = {
            row["span_id"].rsplit("#", 1)[1]: row["details_json"]["words"]
            for row in records.rows("annotation")
        }
        self.assertEqual(
            notes["Mat.1.1"],
            [
                {"row": 1, "type": "NKO", "editions": "NA28+NA27+TR+Byz"},
                {
                    "row": 2,
                    "type": "K",
                    "word": "δεζ",
                    "editions": "TR+Byz",
                    "gloss": "second",
                    "tags": "G2222=V-PAI-3S",
                },
                # A base word placed elsewhere in one edition keeps the displacement note.
                {
                    "row": 3,
                    "type": "NKO",
                    "editions": "NA28+NA27+TR«4+Byz",
                    "meaning_variants": "synthetic meaning variant",
                },
                # A base word missing from some editions keeps its edition list.
                {"row": 4, "type": "NKO", "editions": "NA28+TR"},
            ],
        )
        self.assertEqual(
            notes["Mat.1.3"], [{"row": 1, "type": "NKO", "editions": "NA28+TR"}]
        )
        self.assertEqual(notes["Mat.1.4"][0]["word"], "λμν")
        postings = self._postings(records, "word_index")
        crasis = {row["search_key"] for row in postings if row["form"] == "κἀγώ"}
        self.assertTrue(
            {"lemma:G2532", "lemma:G1473", "form:καγω", "grammar:greek:P-1NS"} <= crasis
        )
        self.assertIn("lemma:G20447", {row["search_key"] for row in postings})
        self.assertIn(
            "δι’",
            {row["search_key"] for row in self._postings(records, "source_search")},
        )
        self.assertEqual(
            {row["state"] for row in records.rows("coverage")}, {"available"}
        )

    def test_lxx_second_text_keeps_its_own_verse_and_verses_only_it_prints(self):
        # A second text may print a word in another verse than the base word around it, and a
        # verse the base text lacks: both reach the variants note with the edition's own verse.
        rows = [
            fixture.row(
                "2Sa.1.1#01=RT",
                "Καὶ ()",
                "",
                "G2532=C",
                "καί=",
                "Rahlfs+Theodotion",
                "",
                "",
                "Theodotion 2Sa.1.2 tf/1935/word.tf#node-1",
            ),
            fixture.row(
                "2Sa.1.1#02=T",
                "δὲ ()",
                "",
                "",
                "",
                "Theodotion",
                "",
                "",
                "Theodotion 2Sa.1.1 tf/1935/word.tf#node-2",
            ),
            fixture.row(
                "2Sa.1.2#01=T",
                "ἰδοὺ ()",
                "",
                "",
                "",
                "Theodotion",
                "",
                "",
                "Theodotion 2Sa.1.2 tf/1935/word.tf#node-3",
            ),
        ]
        component, raw, storage = fixture.lxx_component(
            fixture.HEADER + rows, editions=["Rahlfs", "Theodotion"]
        )
        records = prepare_unit(
            raw, component.with_storage(storage), "2Sa", ["2Sa.1.1", "2Sa.1.2"]
        )
        notes = {
            row["span_id"].rsplit("#", 1)[1]: row["details_json"]
            for row in records.rows("annotation")
        }
        self.assertEqual(
            notes["2Sa.1.1"]["words"],
            [
                {
                    "row": 1,
                    "type": "RT",
                    "editions": "Rahlfs+Theodotion",
                    "places": "Theodotion 2Sa.1.2",
                },
                {
                    "row": 2,
                    "type": "T",
                    "word": "δὲ",
                    "editions": "Theodotion",
                    "gloss": "",
                    "tags": "",
                },
            ],
        )
        self.assertEqual(
            notes["2Sa.1.2"]["words"],
            [
                {
                    "row": 1,
                    "type": "T",
                    "word": "ἰδοὺ",
                    "editions": "Theodotion",
                    "gloss": "",
                    "tags": "",
                }
            ],
        )

    def test_lxx_amalgam_uses_its_registered_identity_and_editions(self):
        component, raw, storage = fixture.lxx_component()
        self.assertEqual(component.original_key, storage.locator)
        with self.assertRaises(RecordError):
            component.identity()
        component = component.with_storage(storage)
        records = prepare_unit(raw, component, "2Sa", ["2Sa.1.1", "2Sa.1.3"])
        verses = book_verses(read_component(raw, component), component, "2Sa")
        text = book_text(verses, component, "2Sa")
        self.assertEqual(
            dict(text.units), {"2Sa.1.1": "Καὶ ἐγένετο", "2Sa.1.3": "ἰδοὺ"}
        )
        # A retained book is its own revision: its text starts at zero, wherever it stands in the list.
        self.assertEqual(text.order_bases[0], 0)
        notes = {
            row["span_id"].rsplit("#", 1)[1]: row["details_json"]
            for row in records.rows("annotation")
        }
        kaige = ["Rahlfs operative; Swete operative"]
        self.assertEqual(
            notes["2Sa.1.1"],
            {
                "words": [
                    {"row": 1, "type": "RSL", "spelling_variants": "Lagarde: Καί"},
                    {"row": 2, "type": "RS", "editions": "Rahlfs+Swete"},
                    {
                        "row": 3,
                        "type": "L",
                        "word": "δὲ",
                        "editions": "Lagarde",
                        "gloss": "",
                        "tags": "",
                    },
                ],
                "kaige": kaige,
            },
        )
        # A word in every edition needs no entry; the verse keeps its kaige label.
        self.assertEqual(notes["2Sa.1.3"], {"words": [], "kaige": kaige})
        self.assertEqual(
            {row["id"] for row in records.rows("source_node")}, set(storage.nodes)
        )
        # A book holding only Rahlfs declares only Rahlfs: its words need no entry.
        rahlfs = [
            fixture.row("2Sa.1.1#01=R", "Καὶ ()", "", "G2532=C", "καί=", "Rahlfs"),
        ]
        component, raw, storage = fixture.lxx_component(
            fixture.HEADER + rahlfs, editions=["Rahlfs"]
        )
        records = prepare_unit(raw, component.with_storage(storage), "2Sa", ["2Sa.1.1"])
        self.assertEqual(records.rows("annotation"), [])
        # A verse printed out of number order (as in Jeremiah) keeps the source order.
        rahlfs.insert(
            0,
            fixture.row(
                "2Sa.1.2(1.3)#01=R", "ἰδοὺ ()", "", "G2400=I", "ἰδού=", "Rahlfs"
            ),
        )
        component, raw, storage = fixture.lxx_component(
            fixture.HEADER + rahlfs, editions=["Rahlfs"]
        )
        verses = book_verses(read_component(raw, component), component, "2Sa")
        text = book_text(verses, component, "2Sa")
        self.assertEqual([unit for unit, _ in text.units], ["2Sa.1.3", "2Sa.1.1"])
        first, second = text.order_bases
        self.assertEqual(second - first, len("ἰδοὺ"))

    @staticmethod
    def _lxx_records(second_row_tag):
        rahlfs = [
            fixture.row("2Sa.1.1#01=R", "Καὶ ()", "", "G2532=C", "καί=", "Rahlfs"),
            fixture.row(
                "2Sa.1.1#02=R",
                "δειλινὸν ()",
                "",
                second_row_tag,
                "δειλιν\u1f79ς=",
                "Rahlfs",
            ),
        ]
        component, raw, storage = fixture.lxx_component(
            fixture.HEADER + rahlfs, editions=["Rahlfs"]
        )
        return prepare_unit(raw, component.with_storage(storage), "2Sa", ["2Sa.1.1"])

    def test_lxx_word_with_an_empty_tag_is_found_by_its_printed_lemma(self):
        records = self._lxx_records("")
        states = {row["capability"]: row["state"] for row in records.rows("coverage")}
        self.assertEqual(states["lemma_exact"], "available")
        lemmas = {
            row["search_key"]
            for row in self._postings(records, "word_index")
            if row["lookup_kind"] == "lemma"
        }
        self.assertEqual(lemmas, {"lemma:G2532", "lemma:δειλινός"})

    def test_lxx_word_with_an_unreadable_tag_is_not_replaced_by_its_lemma(self):
        records = self._lxx_records("G2532=")
        states = {row["capability"]: row["state"] for row in records.rows("coverage")}
        self.assertEqual(states["lemma_exact"], "partial")

    def test_word_present_in_every_edition_needs_no_annotation(self):
        lines = fixture.tagnt_lines()
        lines[-2] = fixture.row(
            "Mat.1.2(1.3)#01=NKO",
            "ηθι. (ēthi)",
            "there",
            "G3333=ADV",
            "ηθι=there",
            "NA28+NA27+Tyn+SBL+WH+Treg+TR+Byz",
        )
        component, raw = fixture.component("tagnt", lines)
        self.assertEqual(
            prepare_unit(raw, component, "Mat", ["Mat.1.3"]).rows("annotation"), []
        )

    def test_two_words_in_one_hebrew_row_stay_two_words(self):
        lines = fixture.tahot_lines()
        lines[-1] = fixture.row(
            "Exo.1.2(1.3)#03=Q(K)",
            "בָּא//גָד\\׃",
            "ba gad",
            "fortune came",
            "{H0935G}//{H1409}\\H9016",
            "HVqp3ms//Ncmsa",
        )
        component, raw = fixture.component("tahot", lines)
        text = book_text(
            book_verses(read_component(raw, component), component, "Exo"),
            component,
            "Exo",
        )
        self.assertEqual(text.unit("Exo.1.3"), "יָכ בָּא גָד׃")
        records = prepare_unit(raw, component, "Exo", ["Exo.1.3"])
        words = {
            row["form"]: row
            for row in self._postings(records, "word_index")
            if row["lookup_kind"] == "lemma"
        }
        self.assertEqual(set(words), {"יָכ", "בָּא", "גָד"})
        # Each word keeps only its own morphemes: no lemma or grammar of the other word.
        self.assertEqual(
            [
                (a["lemma_id"], a["grammar"]["morphology"])
                for a in words["בָּא"]["analyses"]
            ],
            [("H0935G", "Vqp3ms")],
        )
        self.assertEqual(
            [
                (a["lemma_id"], a["grammar"]["morphology"])
                for a in words["גָד"]["analyses"]
            ],
            [("H1409", "Ncmsa")],
        )
        lemma_forms = {
            row["search_key"]: row["form"]
            for row in self._postings(records, "word_index")
            if row["lookup_kind"] == "lemma"
        }
        self.assertEqual(
            (lemma_forms["lemma:H0935G"], lemma_forms["lemma:H1409"]), ("בָּא", "גָד")
        )

    def test_one_word_split_by_a_maqaf_keeps_its_one_analysis(self):
        lines = fixture.tahot_lines()
        lines[-1] = fixture.row(
            "Exo.1.2(1.3)#03=L",
            "כְּדָרְ\\־לָעֹמֶר",
            "kedorlaomer",
            "Kedorlaomer",
            "{H3540}\\H9014",
            "HNpm",
        )
        component, raw = fixture.component("tahot", lines)
        records = prepare_unit(raw, component, "Exo", ["Exo.1.3"])
        forms = {
            row["form"]: row
            for row in self._postings(records, "word_index")
            if row["lookup_kind"] == "lemma" and row["search_key"] == "lemma:H3540"
        }
        self.assertEqual(set(forms), {"כְּדָרְ", "לָעֹמֶר"})

    def test_untagged_word_is_reported_as_partial_word_coverage(self):
        lines = fixture.tagnt_lines()
        lines[-6] = fixture.row(
            "Mat.1.1#01=NKO", "Αβγ (Abg)", "first", "untagged", "", "NA28"
        )
        component, raw = fixture.component("tagnt", lines)
        records = prepare_unit(raw, component, "Mat", ["Mat.1.1"])
        states = {row["capability"]: row["state"] for row in records.rows("coverage")}
        self.assertEqual(states["source_context"], "available")
        self.assertEqual(states["lemma_exact"], "partial")

    def test_refuses_altered_originals_and_foreign_verses(self):
        component, raw = fixture.component("tahot")
        with self.assertRaisesRegex(RecordError, "differs from the pinned"):
            prepare_unit(raw + b" ", component, "Exo", ["Exo.1.1"])
        for book, units in (
            ("Exo", ["Exo.9.9"]),
            ("Exo", []),
            ("Exo", ["Exo.1.1", "Exo.1.1"]),
            ("Gen", ["Gen.1.1"]),
        ):
            with self.subTest(units=units), self.assertRaises(RecordError):
                prepare_unit(raw, component, book, units)

    def test_order_bases_are_checked(self):
        NativeText("c", (("a", "xy"), ("b", "z")), order_bases=(10, 12))
        for bases in ((10, 11), (5,), (-1, 3), (2**53, 2**53 + 5)):
            with self.subTest(bases=bases), self.assertRaises(RecordError):
                NativeText("c", (("a", "xy"), ("b", "z")), order_bases=bases)

    def test_search_rules(self):
        hebrew, greek = RULES["hebrew"], RULES["greek"]
        text = "אָ֣בֹג דֶה־וָז׃ פ"
        self.assertEqual(
            [text[s:e] for s, e in hebrew.tokenize(text)], ["אָ֣בֹג", "דֶה", "וָז"]
        )
        self.assertEqual(hebrew.normalize("אָ֣בֹג"), "אָבֹג")
        text = "Ἰησοῦ, δι᾽ αὐτοῦ·"
        self.assertEqual(
            [text[s:e] for s, e in greek.tokenize(text)], ["Ἰησοῦ", "δι᾽", "αὐτοῦ"]
        )
        self.assertEqual(greek.normalize("Ἰησοῦς"), "ιησουσ")

    @staticmethod
    def _postings(records, kind):
        rows = []
        for artifact in records.rows("artifact"):
            if artifact["format"] == "application/x-ndjson" and artifact[
                "output_id"
            ].startswith(kind):
                rows.extend(
                    json.loads(line)
                    for line in records.blobs[artifact["id"]].splitlines()
                )
        return rows


class RecipeTest(unittest.TestCase):
    def assert_pinned(self, value, component, manifest, pinned):
        item = pinned[component.component]
        self.assertEqual(
            (component.sha256, component.byte_count),
            (item["sha256"], item["byte_count"]),
        )
        self.assertEqual(value["manifest_revision"], manifest["manifest_revision"])

    def test_committed_recipes_resolve_and_fit_control_limits(self):
        recipes = load_recipes()
        books = [
            revision.rsplit("/", 1)[0]
            for revision in recipes
            if revision.startswith("stepbible-t")
            and not revision.split("/")[0].endswith("-lookup")
        ]
        mappings = [item for item in books if item.split("/")[0].endswith("-reader")]
        base = {item for item in books if item not in mappings}
        self.assertEqual(len(base), 66)
        self.assertCountEqual(
            mappings,
            [
                f"{recipe_id}-reader/{source_revision}"
                for recipe_id, source_revision in (key.split("/") for key in base)
            ],
        )
        manifest = json.loads(
            (ROOT / "collection/manifests/stepbible-data-5de0a47f35f0.json").read_text()
        )
        pinned = {item["component"]: item for item in manifest["components"]}
        for path in _book_recipe_files():
            with self.subTest(recipe=path.stem):
                value = json.loads(path.read_text(encoding="utf-8"))
                self.assertEqual(path.read_text(encoding="utf-8"), dumps(value))
                book = BookRecipe.from_recipe(value)
                component = book.component
                self.assert_pinned(value, component, manifest, pinned)
                units = value["units"]
                prepare = [unit for unit in units if unit["kind"] == "prepare"]
                self.assertEqual(
                    [u["kind"] for u in units],
                    ["prepare"] * len(prepare) + ["quality"],
                )
                self.assertLessEqual(len(prepare), MAX_PREPARE_UNITS)
                verses = [
                    verse
                    for unit in prepare
                    for verse in unit["native_extent"]["unit_ids"]
                ]
                self.assertTrue(
                    all(
                        len(unit["native_extent"]["unit_ids"]) <= MAX_VERSES
                        for unit in prepare
                    )
                )
                self.assertEqual(verses, units[-1]["native_extent"]["unit_ids"])
                self.assertEqual(len(set(verses)), len(verses))
                self.assertTrue(
                    all(verse.startswith(book.book + ".") for verse in verses)
                )
                self.assertEqual(
                    units[-1]["depends_on"], [unit["unit_id"] for unit in prepare]
                )
                self.assertEqual(
                    units[-1]["required_capabilities"], value["capabilities"]
                )
                if path.stem.endswith("-reader"):
                    original = json.loads(
                        (
                            path.parent / (path.stem.removesuffix("-reader") + ".json")
                        ).read_text()
                    )
                    self.assertEqual(value["parameters"], original["parameters"])
                    self.assertEqual(value["native_extent"], original["native_extent"])
                    original_prepare = [
                        u for u in original["units"] if u["kind"] == "prepare"
                    ]
                    self.assertEqual(
                        verses,
                        [
                            v
                            for u in original_prepare
                            for v in u["native_extent"]["unit_ids"]
                        ],
                    )
                    if path.stem == "stepbible-tahot-1ch-reader":
                        groups = [u["native_extent"]["unit_ids"] for u in prepare]
                        self.assertEqual(
                            original_prepare[2]["native_extent"]["unit_ids"][0],
                            "1Ch.12.5",
                        )
                        self.assertEqual(groups[2][0], "1Ch.12.1")
                        self.assertEqual(
                            [len(group) for group in groups], [236, 232, 240, 235]
                        )
                        self.assertTrue(value["revision"].endswith("/4"))
                    else:
                        self.assertEqual(
                            [u["native_extent"] for u in prepare],
                            [u["native_extent"] for u in original_prepare],
                        )

    def test_fetch_recipes_cover_every_pinned_file_once(self):
        manifest = json.loads(
            (ROOT / "collection/manifests/stepbible-data-5de0a47f35f0.json").read_text()
        )
        pinned = {item["component"]: item for item in manifest["components"]}
        fetches = {}
        for path in sorted(
            (ROOT / "collection/recipes").glob("stepbible-fetch-*.json")
        ):
            with self.subTest(recipe=path.stem):
                value = json.loads(path.read_text(encoding="utf-8"))
                self.assertEqual(path.read_text(encoding="utf-8"), dumps(value))
                component = ComponentFetch.from_recipe(value).component
                self.assertEqual(path.stem, f"stepbible-fetch-{component.component}")
                self.assert_pinned(value, component, manifest, pinned)
                pins = dict(value["parameters"])
                self.assertEqual(
                    pins.pop("admission_record"), admission_record(component)
                )
                fetches[component.component] = (pins, value["task_inputs"])
        # Every file a book recipe reads is fetched by exactly one recipe with the same pin.
        for path in _book_recipe_files():
            value = json.loads(path.read_text(encoding="utf-8"))
            book = value["parameters"]
            self.assertEqual(
                fetches[book["component"]], (book, value["task_inputs"]), path.stem
            )
        self.assertEqual(set(fetches), {key for key in pinned if key in fetches})

    def test_fetch_recipe_must_match_its_component(self):
        value = fetch_recipe(fixture.component("tahot")[0])
        ComponentFetch.from_recipe(value)
        for change in (
            {"native_extent": {"book": "Exo"}},
            {"capabilities": ["word_exact"]},
            {"dependencies": []},
            {"task_inputs": []},
            {"task_inputs": value["task_inputs"][:1]},
            {"parameters": {**value["parameters"], "commit": "main"}},
            {"units": []},
            {"units": [{**value["units"][0], "unit_id": "fetch"}]},
            {
                "adapter": {
                    "name": "stepbible-fetch",
                    "method_version": "stepbible-fetch/0",
                }
            },
        ):
            with self.subTest(change=change), self.assertRaises(ValueError):
                ComponentFetch.from_recipe({**value, **change})

    def test_fetch_recipe_states_the_admission_record_of_its_own_file(self):
        value = fetch_recipe(fixture.component("tahot")[0])
        stated = value["parameters"]["admission_record"]
        for change in (
            None,
            {**stated, "both_hosts_eligible": False},
            {**stated, "terms_basis": "CC BY 4.0"},
            {**stated, "notices": ["Another source"]},
            {**stated, "restrictions": []},
        ):
            parameters = {**value["parameters"], "admission_record": change}
            with self.subTest(change=change), self.assertRaises(ValueError):
                ComponentFetch.from_recipe({**value, "parameters": parameters})

    def test_recipe_must_match_its_component(self):
        value, _, _ = fixture.recipe("tahot")
        for change in (
            {
                "native_extent": {
                    "book": "Mat",
                    "coordinate_version": value["native_extent"]["coordinate_version"],
                }
            },
            {"native_extent": {"book": "Exo", "coordinate_version": "other"}},
            {"dependencies": []},
            {"task_inputs": []},
            {"parameters": {**value["parameters"], "commit": "main"}},
            {"parameters": {**value["parameters"], "script": "x"}},
            {
                "adapter": {
                    "name": DECLARATION.name,
                    "method_version": "stepbible-tagged/0",
                }
            },
        ):
            with self.subTest(change=change), self.assertRaises(ValueError):
                BookRecipe.from_recipe({**value, **change})

    def test_original_stays_in_protected_storage(self):
        component, _ = fixture.component("tahot")
        self.assertTrue(
            component.original_key.startswith(
                f"originals/{component.revision_id}/{component.sha256}/"
            )
        )
        row = ComponentFetch.from_recipe(fetch_recipe(component)).admission
        # CC BY 4.0 allows redistribution; STEPBible's request not to repost is a notice, and the
        # owner keeps the originals in private R2 only.
        self.assertEqual(row["public_redistribution"], "allowed")
        self.assertTrue(
            any("please do not post copies" in notice for notice in row["notices_json"])
        )
        self.assertNotIn("git_history", row["permitted_uses_json"])


class RunnerFlowTest(unittest.TestCase):
    """Acquire, prepare two units and quality-check a synthetic book through `run_job`."""

    def setUp(self):
        self.api = LoopbackApi().__enter__()
        self.addCleanup(self.api.__exit__, None, None, None)
        self.recipe_value, self.component, self.raw = fixture.recipe(
            "tahot", groups=[["Exo.1.1"], ["Exo.1.3"]]
        )
        book = BookRecipe.from_recipe(self.recipe_value)
        self.recipe = Recipe(prepare=book.prepare, read_source=book.read_source)
        self.fetch_value = fetch_recipe(self.component)
        fetch = ComponentFetch.from_recipe(self.fetch_value)
        self.fetch = Recipe(acquire=fetch.acquire, declares=fetch.declares)
        self.storage = storage_for(self.api)
        self.client = control_client_for(self.api)
        self.api.control_handler = dispatched_control(lambda: self.current, RUN_ID)
        self.inputs = [
            {"kind": "acquisition", "id": self.component.acquisition_id},
            {"kind": "source_revision", "id": self.component.revision_id},
        ]

    def job_run(self, unit_id, **changes):
        value = self.fetch_value if unit_id == "acquire" else self.recipe_value
        # The registry holds the book's fetch and build recipe, as the reviewed files do.
        registry = {
            self.fetch_value["revision"]: self.fetch,
            self.recipe_value["revision"]: self.recipe,
        }
        with mock.patch.dict(RECIPES, registry):
            changes.setdefault("task_id", "task-stepbible")
            return run_recipe_unit(self, value, unit_id, RUN_ID, **changes)

    def test_acquire_prepare_and_quality_with_task_scoped_reads(self):
        def download(route, destination):
            self.assertEqual(
                (route.url, route.expected_sha256),
                (self.component.url, self.component.sha256),
            )
            destination.write_bytes(self.raw)
            return mock.Mock(complete=True, path=destination)

        with mock.patch(
            "css_preparation.acquire.fetch.transfer", side_effect=download
        ) as fetched:
            result = self.job_run("acquire")
        self.assertEqual(result["state"], "succeeded", result["diagnostics"])
        self.assertEqual(fetched.call_count, 1)
        self.assertEqual(self.api.objects[self.component.original_key], self.raw)
        self.assertEqual(
            self.storage.read_row("source_node", self.component.revision_id)["kind"],
            "source_revision",
        )
        # A second task acquiring the same component reuses the retained original and identical rows.
        with mock.patch("css_preparation.acquire.fetch.transfer") as fetched:
            self.assertEqual(
                self.job_run("acquire", task_id="task-other")["state"], "succeeded"
            )
        fetched.assert_not_called()

        outputs = []
        for unit in ("prepare-01", "prepare-02"):
            result = self.job_run(unit)
            self.assertEqual(result["state"], "succeeded", result["diagnostics"])
            self.assertEqual(contract_errors("job_result", result), [])
            ids = {
                self.storage.read_row("artifact", ref["artifact_id"])["output_id"]
                for ref in result["output_refs"]
            }
            outputs.extend(sorted(ids))
        self.api.queries.clear()
        result = self.job_run("quality", constraints={"candidate": {"added": outputs}})
        self.assertEqual(result["state"], "succeeded", result["diagnostics"])
        self.assertEqual(len(result["coverage_refs"]), 10)
        reads = [
            sql
            for sql in self.api.queries
            if sql.lstrip().startswith("SELECT * FROM (")
        ]
        self.assertTrue(reads)
        self.assertTrue(all(" WHERE " in sql for sql in reads))

    def test_gate_vouches_only_for_declared_unsaved_inputs(self):
        # Before acquisition, only the acquire unit may name the unsaved source revision.
        refused = self.job_run("prepare-01")
        self.assertEqual(refused["state"], "cancelled")
        # Control blocks at once on this code instead of retrying: the task's inputs are wrong.
        self.assertEqual(
            [item["code"] for item in refused["diagnostics"]], ["input_not_registered"]
        )
        changed = [
            {
                "kind": "acquisition",
                "id": self.component.acquisition_id,
                "sha256": "0" * 64,
            },
            self.inputs[1],
        ]
        self.assertEqual(
            self.job_run("acquire", input_refs=changed)["state"], "cancelled"
        )
        other = [
            {"kind": "acquisition", "id": "stepbible-data:aaaaaaaaaaaa:tahot-isa-mal"},
            self.inputs[1],
        ]
        self.assertEqual(
            self.job_run("acquire", input_refs=other)["state"], "cancelled"
        )
        self.assertEqual(self.api.batches, [])

    def test_another_file_under_a_recorded_component_saves_nothing(self):
        def serve(data):
            def download(route, destination):
                destination.write_bytes(data)
                return mock.Mock(complete=True, path=destination)

            return mock.patch(
                "css_preparation.acquire.fetch.transfer", side_effect=download
            )

        with serve(self.raw):
            self.assertEqual(self.job_run("acquire")["state"], "succeeded")
        stored, batches = dict(self.api.objects), len(self.api.batches)
        other = self.raw + b"changed\n"
        changed = {
            "sha256": hashlib.sha256(other).hexdigest(),
            "byte_count": len(other),
        }
        job = {"input_refs": self.inputs}

        # Another path: the recipe states another record than the saved one.
        moved = replace(self.component, path="Translators/other.txt", **changed)
        with serve(other) as fetched, self.assertRaisesRegex(RecordError, "new source"):
            ComponentFetch.from_recipe(fetch_recipe(moved)).acquire(job, self.storage)
        fetched.assert_not_called()
        # Another digest for the same commit and path: that route still holds the old bytes.
        repinned = replace(self.component, **changed)
        with serve(self.raw), self.assertRaisesRegex(RecordError, "pinned component"):
            ComponentFetch.from_recipe(fetch_recipe(repinned)).acquire(
                job, self.storage
            )
        self.assertEqual(self.api.objects, stored)
        self.assertEqual(len(self.api.batches), batches)

        # The recorded file itself is fetched again when its stored copy is missing.
        del self.api.objects[self.component.original_key]
        with serve(self.raw) as fetched:
            ComponentFetch.from_recipe(self.fetch_value).acquire(job, self.storage)
        self.assertEqual(fetched.call_count, 1)
        self.assertEqual(self.api.objects, stored)

    def test_task_without_both_inputs_is_refused(self):
        with mock.patch("css_preparation.acquire.fetch.transfer") as fetched:
            result = self.job_run("acquire", input_refs=self.inputs[:1])
        self.assertEqual(result["state"], "failed")
        fetched.assert_not_called()


if __name__ == "__main__":
    unittest.main()
