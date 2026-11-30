"""Build source evidence and the existing exact-search indexes for edition text."""

from ...indexes.files import PAGE_CAP, build_index_files
from ...indexes.source import build_source_postings
from ...indexes.word import AnalysisAlternative, WordObservation, build_word_postings
from ...prepare.evidence import NativeText, OutputBasis, SourceIdentity, build_evidence
from ...prepare.records import RecordSet
from ..stepbible.rules import grammar_keys
from .book import GREEK, Book

METHOD = "lxx-editions/1"
CAPABILITIES = frozenset(
    {"source_context", "word_exact", "form_exact", "lemma_exact", "grammar_exact"}
)


def _linguistic_words(book: Book, units: list[str]) -> dict:
    words = {}
    for unit in units:
        for edition in book.notes[unit][0].details["editions"]:
            for word in edition["words"]:
                if word.get("tag_origin") and (
                    word.get("lemma") or word.get("strongs")
                ):
                    words[(unit, word["start"], word["end"])] = word
    return words


def _observations(
    book: Book, units: list[str], parts, analysis: str
) -> list[WordObservation]:
    tagged = _linguistic_words(book, units)
    observations = []
    for part in parts:
        for posting in part.postings:
            [segment] = posting["native_reference"]["segments"]
            word = tagged.get((segment["unit_id"], segment["start"], segment["end"]))
            if word is None:
                continue
            occurrence = posting["occurrence_id"]
            grammar = {"language": "greek"}
            if word.get("morphology"):
                grammar["morphology"] = word["morphology"]
            alternative = AnalysisAlternative(
                f"{analysis}:{occurrence}",
                analysis,
                word.get("strongs") or word["lemma"],
                grammar,
                book.metadata["inputs"][book.base_stream]["edition"]
                if word["tag_origin"] == "rahlfs"
                else book.metadata["dataset"],
                word["tag_origin"],
            )
            observations.append(
                WordObservation(
                    occurrence,
                    f"greek:{word['form']}",
                    word["form"],
                    (alternative,),
                )
            )
    return observations


def _indexes(
    book: Book, text: NativeText, evidence: RecordSet, basis: OutputBasis
) -> RecordSet:
    (revision,) = basis.input_revisions
    parameters = {
        "tokenizer_version": GREEK.tokenizer_version,
        "normalization_rule": GREEK.normalization_rule,
        "index_routing": "key-output/1",
    }
    source_basis = OutputBasis(
        "source_search",
        (revision,),
        METHOD,
        parameters,
        basis.extent,
        (basis.output_id,),
    )
    parts = build_source_postings(
        text,
        evidence,
        source_basis,
        GREEK,
        max_units=len(text.units),
        max_scalars=2_000_000,
        max_occurrences=200_000,
    )
    analysis = f"{revision}:tags"
    observations = _observations(book, basis.extent["unit_ids"], parts, analysis)
    word_parts = ()
    if observations:
        word_basis = OutputBasis(
            "word_index",
            (revision, analysis),
            METHOD,
            {**parameters, "grammar_key_version": "lxx-catss/1"},
            basis.extent,
            (basis.output_id,),
        )
        word_parts = build_word_postings(
            text,
            parts,
            observations,
            {analysis: frozenset(word.occurrence_id for word in observations)},
            (analysis,),
            word_basis,
            normalize=GREEK.normalize,
            grammar_keys=grammar_keys,
            max_postings=1_000_000,
        )
    for part in (*parts, *word_parts):
        evidence.merge(build_index_files(part, encoded_page_cap_bytes=PAGE_CAP).records)
    return evidence


def prepare_text(
    identity: SourceIdentity,
    book: Book,
    text: NativeText,
    source_basis: str,
) -> RecordSet:
    units = [unit for unit, _ in text.units]
    basis = OutputBasis(
        "evidence",
        (identity.revision.id,),
        METHOD,
        {"source_basis": source_basis, "base_stream": book.base_stream},
        {"coordinate_version": text.coordinate_version, "unit_ids": units},
    )
    records = build_evidence(
        identity,
        text,
        (span for unit in units for span in book.spans[unit]),
        basis,
        d1_body_max_bytes=0,
        annotations=(note for unit in units for note in book.notes[unit]),
    )
    return _indexes(book, text, records, basis)
