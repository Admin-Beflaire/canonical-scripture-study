"""Common source-row occurrence pages and D1 namespace construction."""

from dataclasses import dataclass

from css_shared.direct_positions import POSITION, position_pages

SOURCE_INDEX_METHOD = "source-rows/1"
POSITION_FORMAT = "direct-positions/1"
INDEX_FAMILIES = frozenset(("word", "form", "lemma", "grammar"))

# Keep the existing empty-ID wire qualifier, not a second index for the base
# text. SOURCE_INDEX_METHOD explicitly identifies the source-row semantics.
SOURCE_QUALIFIER = {"qualifier_kind": "base", "qualifier_id": ""}


@dataclass(frozen=True)
class KeyPage:
    family: str
    language: str
    key: str
    ordinal: int
    positions: bytes
    hit_count: int


def key_pages_from_hits(hits, page_hits):
    result = []
    for (family, language, key), positions in sorted(hits.items()):
        for ordinal, payload in enumerate(position_pages(positions, page_hits)):
            result.append(
                KeyPage(
                    family,
                    language,
                    key,
                    ordinal,
                    payload,
                    len(payload) // POSITION.size,
                )
            )
    return tuple(result)



def source_namespace(family, language, rule, extent, analysis_basis, component_id, gap):
    return {
        "family": family,
        "language": language,
        "method_version": SOURCE_INDEX_METHOD,
        **SOURCE_QUALIFIER,
        "state": "partial" if gap else "available",
        "gap_reason": gap,
        "extent": extent,
        "normalization_rule": rule.normalization_rule
        if family in ("word", "form")
        else "source-exact/1",
        "tokenizer_version": rule.tokenizer_version,
        "analysis_basis": analysis_basis,
        "index_encoding": POSITION_FORMAT,
        "component_ids": [component_id],
    }


def write_source_pages(builder, pages):
    for page in pages:
        builder.add(
            "exact_key",
            family=page.family,
            language=page.language,
            key=page.key,
            method_version=SOURCE_INDEX_METHOD,
            **SOURCE_QUALIFIER,
            ordinal=page.ordinal,
            kind="positions",
            coverage_state="available",
            positions=page.positions,
            hit_count=page.hit_count,
        )
