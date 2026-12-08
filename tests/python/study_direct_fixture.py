"""Active-scope data for Study's tests, built by the production direct preparers from
synthetic source-shaped inputs. Run with a database path; prints the stored objects."""

import base64
from contextlib import closing
import json
import sqlite3
import sys

from css_preparation.adapters.lxx_editions.direct import METHOD, edition_candidate
from css_preparation.adapters.stepbible.direct_candidate import tagged_candidate
from css_preparation.adapters.stepbible.direct_shards import METHOD as TAGGED
from css_preparation.adapters.language_aid_entries import (
    bdb_entries,
    bdb_index_entries,
    step_entries,
)
from css_preparation.executor.scope_candidate import stage_candidate, verify_candidate
from css_preparation.prepare.direct import DirectBuilder, ScopeInput
from css_preparation.prepare.direct_entries import (
    aid_candidate,
    merge_aid_rows,
    package_candidate,
    statement_candidate,
)
from css_preparation.prepare.direct_literary import literary_candidate
from css_preparation.prepare.direct_source_entries import source_entry_candidate
from css_preparation.prepare.reader_references import reader_orders
import lxx_edition_fixture as lxx
import stepbible_fixture as step
import test_active_scope_schema as schema
from test_character_statement import FILE
from test_direct_preparation import headed
import test_oshb_bdb as bdb
from test_scope_candidate import Storage
import test_stepbible_lsj as lsj
import test_stepbible_lexicon as lex
import test_stepbible_morphology as morph

# A second chapter, so that a literary unit can cross two shards.
BRIDGE = [
    step.row("Exo.1.22#01=L", "אָב", "av", "end", "{H1234}", "HNcmsa"),
    step.row("Exo.2.1#01=L", "גָד", "gad", "next", "{H2222}", "HVqp3ms"),
    # A verse outside every unit, as the quoted end of a recorded quotation.
    step.row("Exo.3.1#01=L", "דָן", "dan", "later", "{H3333}", "HNcmsa"),
]
LEXICON = "H1234\tH1234G =\tH1234G\tאָבֹג\tabog\tH:N-M\tsynthetic\tRESTRICTED\n"
NAMES = """$========== PERSON(s)
Av@Exo.1.22=H1234\tSynthetic person
– Named\tAv@Exo.1.22\tH1234«H1234=אָב\tAv\tExo.1.22
"""


class Build:
    def __init__(self):
        self.model = schema.ActiveScopeSchemaTests()
        self.model.setUp()
        self.model.db.executescript(
            (schema.ROOT / "schemas/migrations/0028_control_state.sql").read_text(
                encoding="utf-8"
            )
        )
        self.storage = Storage(self.model.db)

    def source(self, scope, revision, coordinate, format, kind, languages, **fields):
        self.model.add_scope(
            scope,
            kind,
            languages=languages,
            source_revision_id=revision,
            **fields,
        )
        return ScopeInput(
            scope, 1, f"{scope}-v1", revision, coordinate, format, "a" * 64, None
        )

    def publish(self, candidate):
        stage_candidate(candidate, self.storage, lambda: None)
        verify_candidate(candidate, self.storage)
        scope = candidate.generation["scope_id"]
        generation = candidate.generation["generation"]
        db = self.model.db
        db.execute(
            "UPDATE scope_generation SET quality_receipt='q', command_scope_receipt='c' "
            "WHERE scope_id=? AND generation=?",
            (scope, generation),
        )
        db.execute(
            "UPDATE scope SET active_generation=? WHERE id=?", (generation, scope)
        )
        db.commit()


def tagged(build):
    component, raw = step.component("tahot", headed("tahot") + BRIDGE)
    source = build.source(
        "tahot",
        component.revision_id,
        component.coordinate_version,
        TAGGED,
        "bible",
        ("hebrew", "aramaic"),
    )
    build.publish(tagged_candidate(raw, component, "Exo", source, build.storage))


def amalgam(build):
    source = build.source(
        "lxx", "lxx-revision", lxx.COORDINATES, METHOD, "bible", ("greek",)
    )
    build.publish(
        edition_candidate(
            source, lxx.direct_book_tsv(), "2Sam", lxx.BASE, build.storage
        )
    )


def translation(build):
    """An admitted translation's plain shape; no real translation is admitted here."""
    source = build.source(
        "web",
        "web-revision",
        "synthetic-translation:verses/1",
        "plain-text/1",
        "translation",
        ("english",),
        textual_basis="Synthetic Hebrew base",
    )
    builder = DirectBuilder(source, build.storage)
    verses = [
        ("Exod.1.1", "These are synthetic names."),
        ("Exod.1.2", "Synthetic second."),
    ]
    identity = builder.object("".join(text for _, text in verses).encode())
    start = 0
    orders = reader_orders()
    for key, text in verses:
        length = len(text.encode())
        builder.add(
            "passage",
            scheme="nrsva/1",
            reference_key=key,
            role="body",
            piece=0,
            reference_ordinal=orders[key],
            native_order=orders[key],
            native_ref_json=builder.reference((key, 0, len(text))),
            mapping_state="exact",
            mapping_basis="synthetic",
            coverage_state="available",
            **builder.range(identity, start, length),
        )
        start += length
    for alias in ("Exod", "Exo"):
        builder.route("nrsva/1", alias, "available")
    build.publish(
        builder.finish(reader_scheme="nrsva/1", capabilities=("source_context",))
    )


def source_entries(build):
    for kind, body in (
        ("commentary", "A covenant interpretation in its own context."),
        ("background", "A covenant custom in its historical setting."),
    ):
        source = build.source(
            kind,
            f"{kind}-revision",
            "synthetic-entry/1",
            "plain-text/1",
            kind,
            ("english",),
        )
        build.publish(
            source_entry_candidate(
                source,
                [
                    (f"{kind}:entry-{i + 1}", body + f" Entry {i + 1}.")
                    for i in range(9 if kind == "commentary" else 1)
                ],
                kind,
                "english",
                build.storage,
            )
        )


def entries(name, original):
    reader = {"bdb": bdb_entries, "bdb-index": bdb_index_entries}.get(name)
    if reader:
        return reader(original, commit=lex.COMMIT)
    return step_entries(name, original, commit=lex.COMMIT)


def aids(build, scope, capability, coordinate, files):
    """One shared-row index over several source components of one aid scope."""
    components = [f"{scope}-v{index + 1}" for index in range(len(files))]
    source = build.source(
        scope,
        f"{files[0][0]}-revision",
        coordinate,
        "aid-amalgam/1",
        "lexicon",
        ("hebrew", "greek"),
    )
    for index, (name, _, _) in enumerate(files[1:], start=2):
        build.model.component(
            scope, f"v{index}", source_revision_id=f"{name}-revision", component=name
        )
    rows = merge_aid_rows(
        (),
        [
            (
                components[index],
                f"{name}-revision",
                language,
                entries(name, text.encode()),
            )
            for index, (name, language, text) in enumerate(files)
        ],
        capability,
    )
    build.publish(aid_candidate(source, rows, capability, components, build.storage))


def statement(build):
    source = build.source(
        "statement",
        "statement-revision",
        "character-statement/1",
        "direct-retained/2",
        "statement",
        ("english",),
    )
    build.publish(statement_candidate(source, FILE, build.storage))


def unit(key, first, last, links):
    return {
        "unit_key": key,
        "kind": "paragraph",
        "direction": "forward",
        "level": "paragraph",
        "basis": {"provider": "synthetic"},
        "uncertainty": "checked",
        "links": links,
        "spans": [
            {
                "scheme": "nrsva/1",
                "book": "Exod",
                "first": first,
                "last": last,
                "role": "member",
                "basis": "synthetic boundary",
            }
        ],
    }


def quotation():
    """2 Samuel quotes Exodus, and a book no active text holds."""
    ends = [("2Sam", "2Sam.11.2", "quoting"), ("Exod", "Exod.3.1", "quoted")]
    ends.append(("Isa", "Isa.1.1", "quoted"))
    return {
        **unit("quotes", "Exod.3.1", "Exod.3.1", ["2Sam.11.2"]),
        "kind": "quotation",
        "direction": "directed",
        "spans": [
            {
                "scheme": "nrsva/1",
                "book": book,
                "first": verse,
                "last": verse,
                "role": role,
                "basis": "synthetic quotation",
            }
            for book, verse, role in ends
        ],
    }


def literary(build):
    source = build.source(
        "units",
        "units-revision",
        "synthetic-units/1",
        "direct-retained/2",
        "literary",
        ("english",),
    )
    build.publish(
        literary_candidate(
            source,
            [
                unit("opening", "Exod.1.1", "Exod.1.2", ["Exod.1.1", "Exod.1.2"]),
                unit("bridge", "Exod.1.22", "Exod.2.1", ["Exod.1.22", "Exod.2.1"]),
                unit("birth", "Exod.2.1", "Exod.2.1", ["Exod.2.1"]),
                quotation(),
            ],
            build.storage,
        )
    )


def package(build):
    held = build.storage.select(
        "SELECT dependency_id, native_ref_json FROM active_passage WHERE scope_id='tahot' "
        "AND scheme='nrsva/1' AND reference_key='Exod.1.1' AND role='word_lines'",
        [],
    )[0]
    source = build.source(
        "package",
        "package-revision",
        "synthetic-package/1",
        "direct-retained/2",
        "package",
        ("english",),
    )
    entry = {
        "kind": "held",
        "attribution": "synthetic package compiler",
        "target_scope_id": "tahot",
        "target_dependency_id": held["dependency_id"],
        "native_ref_json": held["native_ref_json"],
    }
    build.publish(
        package_candidate(
            source,
            {"subject": "names", "entries": [entry]},
            lambda _: True,
            build.storage,
        )
    )


def main(path):
    build = Build()
    tagged(build)
    amalgam(build)
    translation(build)
    source_entries(build)
    aids(
        build,
        "lexicons",
        "lexicon_entry",
        "aid-lexicons/1",
        [
            ("tbesh", "hebrew", lex.HEBREW + LEXICON),
            ("tbesg", "greek", lex.GREEK),
            # A second Greek lexicon, so that one row carries two sources.
            ("tflsj-0-5624", "greek", lsj.BASE),
            # Further aids join the same lexicon rows.
            ("bdb", "hebrew", bdb.BDB),
            ("bdb-index", "hebrew", bdb.INDEX),
        ],
    )
    aids(
        build,
        "grammar",
        "grammar_expansion",
        "aid-morphology/1",
        [("tehmc", "hebrew", morph.HEBREW), ("tegmc", "greek", morph.GREEK)],
    )
    aids(build, "names", "proper_name", "aid-names/1", [("tipnr", "hebrew", NAMES)])
    statement(build)
    literary(build)
    package(build)
    with closing(sqlite3.connect(path)) as target:
        build.model.db.backup(target)
    build.model.doCleanups()
    print(
        json.dumps(
            {
                key: base64.b64encode(data).decode()
                for key, data in build.storage.blobs.items()
            }
        )
    )


if __name__ == "__main__":
    main(sys.argv[1])
