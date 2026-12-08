"""Synthetic edition book rendered by the production Preparation adapter for Study."""

from base64 import b64encode
import hashlib
import json

from css_preparation.adapters.lxx_editions.book import COLUMN_NAMES, COORDINATES, FORMAT
from css_preparation.executor.basis import check_unit_records
from css_preparation.prepare.records import decoded, scoped_query
from css_preparation.runner.recipes import ADAPTERS
from css_preparation.validate.saved import CandidateInventory
from css_preparation.validate.semantic import check_saved_semantics
from css_preparation.validation import SCHEMAS
from preparation_fixture import database, output_bases

BASE = "ra:2Sam"
SWETE = "swete:2Kgdms"
LAGARDE = "l:2Kgdms"
REVISION = "synthetic:lxx:revision"
UNITS = ["2Sam.11.1", "2Sam.11.2", "2Sam.11.3"]


def reading(stream, form, ref, order, **evidence):
    return {
        "stream_key": stream,
        "form": form,
        "native_ref": ref,
        "native_order": order,
        "evidence": f"synthetic:{stream}:{order}",
        **evidence,
    }


def _book_rows():
    first, second, third = UNITS
    band = [{"status": "boundary", "basis": "synthetic debated range"}]
    active = [{"status": "operative", "basis": "synthetic operative range"}]
    a = [
        reading(
            BASE, "Λόγος", first, 1, kaige=band, evidence="tf/1935/word.tf#node-100"
        ),
        reading(SWETE, "λόγος", first, 1),
    ]
    b = [
        reading(
            BASE, "φωνή", second, 2, kaige=active, evidence="tf/1935/word.tf#node-101"
        )
    ]
    common = [reading(BASE, "λόγος", second, 3, evidence="tf/1935/word.tf#node-102")]
    c = [
        reading(
            BASE, "γραφή", third, 4, kaige=active, evidence="tf/1935/word.tf#node-103"
        )
    ]
    lagarde = [
        reading(
            LAGARDE,
            "ῥῆμα",
            "2Kgdms.11.8",
            2,
            manuscripts=[{"id": "synthetic-ms", "evidence": "synthetic scan check"}],
        )
    ]
    reconstruction = [reading(LAGARDE, "ἀρχή", "2Kgdms.11.8", 1)]
    a_id, b_id, common_id, c_id = (f"{BASE}:{node}" for node in range(100, 104))
    return [
        (a_id, a_id, "λογοσ", a, "λόγος", "N.NSM", "G3056", "rahlfs"),
        (b_id, b_id, "φωνη", b, "φωνή", "N.NSF", "G5456", "rahlfs"),
        ("d", b_id, "ρημα", lagarde, "", "", "", ""),
        ("e", b_id, "αρχη", reconstruction, "", "", "", ""),
        (common_id, common_id, "λογοσ", common, "λόγος", "N.NSM", "G3056", "rahlfs"),
        (c_id, c_id, "γραφη", c, "γραφή", "N.NSF", "G1124", "rahlfs"),
    ]


def _book_tsv():
    first, second, third = UNITS
    path = SCHEMAS / "reader-references/nrsva-1.json"
    checksum = hashlib.sha256(path.read_bytes()).hexdigest()
    meta = {
        "dataset": "Synthetic Septuagint editions",
        "book": "2Sam",
        "build_revision": "synthetic",
        "inputs": {
            BASE: {
                "edition": "Rahlfs",
                "revision": "syn",
                "citation": "synthetic base",
            },
            SWETE: {
                "edition": "Swete",
                "revision": "syn",
                "citation": "synthetic comparison",
            },
            LAGARDE: {
                "edition": "Lagarde",
                "recension": "Lucianic",
                "revision": "syn",
                "citation": "synthetic reconstruction",
            },
        },
        "coverage": {
            BASE: [{"state": "checked", "first": first, "last": third}],
            SWETE: [{"state": "checked", "first": first, "last": first}],
            LAGARDE: [
                {"state": "checked", "first": "2Kgdms.11.8", "last": "2Kgdms.11.8"}
            ],
        },
        "reader_map": {
            "catalogue": {"version": "nrsva/1", "sha256": checksum},
            "ranges": [
                {
                    "first": first,
                    "last": second,
                    "stream_keys": [BASE],
                    "evidence": "synthetic range",
                }
            ],
            "links": [
                {
                    "stream_key": BASE,
                    "reader_ref": third,
                    "role": "numbered_text",
                    "status": "missing",
                    "spans": [],
                    "reason": "synthetic checked gap",
                    "evidence": "synthetic gap evidence",
                },
                {
                    "stream_key": BASE,
                    "reader_ref": "2Sam.11.4",
                    "role": "numbered_text",
                    "status": "exact",
                    "spans": [
                        {
                            "native_ref": third,
                            "first_word_id": f"{BASE}:103",
                            "last_word_id": f"{BASE}:103",
                        }
                    ],
                    "evidence": "synthetic shifted native verse",
                },
            ],
        },
    }
    lines = [
        f"# format\t{FORMAT}",
        "# metadata\t" + json.dumps(meta),
        "\t".join(COLUMN_NAMES),
    ]
    lines.extend(
        "\t".join((key, anchor, norm, json.dumps(readings), "[]", *tags))
        for key, anchor, norm, readings, *tags in _book_rows()
    )
    return ("\n".join(lines) + "\n").encode("utf-8")


class FixtureStorage:
    def __init__(self):
        self.data = _book_tsv()
        self.digest = hashlib.sha256(self.data).hexdigest()
        self.nodes = {}
        parent = None
        for kind, key in (
            ("work", "synthetic:lxx"),
            ("edition", "synthetic:lxx:edition"),
            ("representation", "synthetic:lxx:representation"),
            ("source_revision", REVISION),
        ):
            self.nodes[key] = dict(
                id=key,
                name="Synthetic LXX",
                kind=kind,
                parent_id=parent,
                attribution="Synthetic fixture",
                origin="synthetic",
                details_json={},
            )
            parent = key
        self.nodes[REVISION]["details_json"] = dict(
            locator="synthetic/2Sam.tsv",
            sha256=self.digest,
            byte_count=len(self.data),
            versification_scheme="synthetic-lxx/1",
        )

    def read_row(self, table, row_id):
        assert table == "source_node"
        return self.nodes[row_id]

    def read_blob(self, locator):
        assert locator == "synthetic/2Sam.tsv"
        return self.data


def _recipe(digest):
    extent = {"coordinate_version": COORDINATES, "unit_ids": UNITS}
    manifest = "synthetic:lxx:manifest"
    inputs = [{"kind": "source_revision", "id": REVISION}]
    return {
        "recipe_version": "preparation-recipe/1",
        "id": "synthetic-lxx-editions",
        "revision": "synthetic-lxx-editions/1",
        "adapter": {"name": "lxx-editions", "method_version": FORMAT},
        "input_format": FORMAT,
        "parameters": {
            "artifact_sha256": digest,
            "base_stream": BASE,
            "native_scheme": "synthetic-lxx/1",
        },
        "native_extent": {"coordinate_version": COORDINATES, "book": "2Sam"},
        "capabilities": ["source_context", "word_exact", "reader_reference"],
        "manifest_revision": manifest,
        "dependencies": [manifest],
        "task_inputs": inputs,
        "units": [
            {
                "kind": "prepare",
                "unit_id": "prepare",
                "native_extent": extent,
                "depends_on": [],
            },
            {
                "kind": "quality",
                "unit_id": "quality",
                "native_extent": extent,
                "depends_on": ["prepare"],
            },
        ],
    }


def _check_combined_candidate(bound, storage, job, records):
    """The saved text, indexes and reader references share one quality job."""
    db = database()
    try:
        for sql, params in records.statements():
            db.execute(sql, params)
        blobs = {
            row["registered_locator"]: records.blobs[row["id"]]
            for row in records.rows("artifact")
        }

        def read_rows(kind, ids):
            sql, params = scoped_query(kind, ids)
            return decoded(db.execute(sql, params))

        checked = check_saved_semantics(
            job,
            CandidateInventory(added=output_bases(records)),
            read_rows=read_rows,
            read_blob=blobs.__getitem__,
            read_source=lambda revision: bound.read_source(revision, storage),
            rebuild=lambda quality: bound.read_expected(quality, storage),
        )
        assert set(checked.saved.output_ids) == set(records.output_ids())
        assert set(job["required_capabilities"]) <= set(checked.capabilities)
    finally:
        db.close()


def fixture():
    storage = FixtureStorage()
    recipe = _recipe(storage.digest)
    bound = ADAPTERS[("lxx-editions", FORMAT)](recipe)
    job = {
        **recipe["units"][0],
        "input_refs": recipe["task_inputs"],
        "dependency_refs": [],
    }
    records = bound.prepare(job, storage)
    check_unit_records(job, records)
    quality = {
        **recipe["units"][1],
        "input_refs": recipe["task_inputs"],
        "required_capabilities": recipe["capabilities"],
    }
    _check_combined_candidate(bound, storage, quality, records)
    return {
        "revision": REVISION,
        "statements": records.statements(),
        "outputs": records.output_ids(),
        "blobs": {
            row["registered_locator"]: b64encode(records.blobs[row["id"]]).decode(
                "ascii"
            )
            for row in records.rows("artifact")
        },
    }


if __name__ == "__main__":
    print(json.dumps(fixture()))


WITNESS = "ms:synthetic"
WITNESS_ONLY = "ms:synthetic:only"


def direct_book_tsv():
    """Shared source-shaped fixture with explicit manuscript and editorial streams."""
    lines = _book_tsv().decode("utf-8").splitlines()
    metadata = json.loads(lines[1].split("\t", 1)[1])
    metadata["inputs"][WITNESS] = {
        "kind": "manuscript",
        "edition": "Synthetic manuscript",
        "revision": "syn",
        "citation": "synthetic facsimile",
    }
    # Only the second word of the second native verse corresponds to this
    # additional reader anchor. Do not treat its entire verse as the span.
    metadata["reader_map"]["links"].append(
        {
            "stream_key": BASE,
            "reader_ref": "2Sam.11.5",
            "role": "numbered_text",
            "status": "partial",
            "spans": [
                {
                    "native_ref": UNITS[1],
                    "first_word_id": f"{BASE}:102",
                    "last_word_id": f"{BASE}:102",
                }
            ],
            "evidence": "synthetic checked part-verse boundary",
        }
    )
    for reader_ref in ("2Sam.11.5", "2Sam.11.6"):
        metadata["reader_map"]["links"].append(
            {
                "stream_key": BASE,
                "reader_ref": reader_ref,
                "role": "superscription",
                "status": "exact",
                "spans": [
                    {
                        "native_ref": UNITS[0],
                        "first_word_id": f"{BASE}:100",
                        "last_word_id": f"{BASE}:100",
                    }
                ],
                "evidence": "synthetic checked title",
            }
        )
    metadata["coverage"][WITNESS] = [
        {"state": "checked", "first": "MS.11.1", "last": "MS.11.1"},
        {"state": "lacuna", "first": "MS.11.2", "last": "MS.11.3"},
    ]
    lines[1] = "# metadata\t" + json.dumps(metadata)
    first = lines[3].split("\t")
    readings = json.loads(first[3])
    readings.append(
        reading(
            WITNESS,
            "λόγος",
            "MS.11.1",
            2,
            grade="Gold",
            kaige=[{"status": "boundary", "basis": "synthetic cited judgment"}],
            evidence="synthetic facsimile:1",
        )
    )
    first[3] = json.dumps(readings)
    lines[3] = "\t".join(first)
    lines.insert(
        4,
        "\t".join(
            (
                WITNESS_ONLY,
                first[0],
                "αρχη",
                json.dumps(
                    [
                        reading(
                            WITNESS,
                            "ἀρχή",
                            "MS.11.1",
                            1,
                            grade="Silver",
                            evidence="synthetic facsimile:2",
                        )
                    ]
                ),
                "[]",
                "",
                "",
                "",
                "",
            )
        ),
    )
    second = lines[5].split("\t")
    second[4] = json.dumps(
        [
            {
                "stream_key": WITNESS,
                "native_ref": "MS.11.1",
                "state": "omission",
                "evidence": "synthetic checked omission",
            }
        ]
    )
    lines[5] = "\t".join(second)
    return ("\n".join(lines) + "\n").encode("utf-8")
