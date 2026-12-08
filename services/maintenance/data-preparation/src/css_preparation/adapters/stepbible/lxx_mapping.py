"""Resolve the retained LXX reader map against native shard locators."""

from collections import Counter
from dataclasses import dataclass, replace
import hashlib
import json

from ...prepare.reader_references import (
    chapter_anchors,
    reader_catalogue,
    reader_orders,
)
from ...prepare.records import RecordError
from ...validation import SCHEMAS


@dataclass(frozen=True)
class ReaderGap:
    reference: str
    role: str
    piece: int
    state: str
    reason: str
    basis: str


def source_metadata(documentation):
    lines = [
        line.split("\t", 1)[1]
        for line in documentation.decode("utf-8").splitlines()
        if line.startswith("# metadata\t")
    ]
    if len(lines) != 1:
        raise RecordError("Retained LXX requires one reviewed metadata record")
    try:
        return json.loads(lines[0])
    except ValueError as error:
        raise RecordError("Invalid retained LXX metadata") from error


# The retained builder prints its own Rahlfs book codes in the metadata.
_PRINTED_BOOK = {"Eccl": "Qoh", "Song": "Cant"}


def _reader_ref(ref, canonical):
    prefix, chapter, verse = ref.split(".")
    if prefix not in (canonical, _PRINTED_BOOK.get(canonical)):
        raise RecordError("Edition reader link names a different book")
    return f"{canonical}.{int(chapter)}.{int(verse)}"


def _reader_role(ref, role, anchors, canonical):
    ref = _reader_ref(ref, canonical)
    if canonical in ("Ps", "PsSol", "Odes") and ref.endswith(".0"):
        chapter = ref.rsplit(".", 1)[0] + "."
        # Some odes start at verse 9, 26, etc.; titles belong to the
        # first checked reader verse, not an invented verse 1.
        first = [anchor for anchor in anchors if anchor.startswith(chapter)]
        if not first:
            raise RecordError("Title has no reader chapter")
        ref, role = min(first, key=lambda a: int(a.rsplit(".", 1)[1])), "superscription"
    if ref not in anchors or role not in ("numbered_text", "superscription"):
        raise RecordError("Edition reader link lies outside the checked catalogue")
    return ref, role


def _native_key(ref, book, canonical):
    prefix, chapter, verse = ref.split(".")
    if prefix not in (book, canonical, _PRINTED_BOOK.get(canonical)):
        raise RecordError("Edition map names another native book")
    return f"{book}.{int(chapter)}.{int(verse)}"


def _basis(entry):
    if not entry.get("evidence"):
        raise RecordError("Edition correspondence has no attributed evidence")
    return json.dumps(entry, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _checked_map(documentation, book):
    meta = source_metadata(documentation)
    catalogue, info = reader_catalogue(book)
    canonical = info["book_id"]
    stream = f"ra:{meta['book']}"
    if (
        meta["book"] != _PRINTED_BOOK.get(canonical, canonical)
        or stream not in meta["inputs"]
    ):
        raise RecordError("Retained LXX base stream differs from the checked book")
    mapping = meta["reader_map"]
    expected = {
        "version": catalogue["reader_scheme_version"],
        "sha256": hashlib.sha256(
            (SCHEMAS / "reader-references/nrsva-1.json").read_bytes()
        ).hexdigest(),
    }
    if mapping["catalogue"] != expected:
        raise RecordError("Retained LXX map uses a different reader catalogue")
    anchors = [ref for chapter in chapter_anchors(info) for ref in chapter]
    return mapping, stream, canonical, anchors


def _declared_links(mapping, stream, anchors, canonical):
    explicit = {}
    anchor_set = set(anchors)
    for entry in mapping["links"]:
        if entry["stream_key"] != stream:
            continue
        key = _reader_role(entry["reader_ref"], entry["role"], anchor_set, canonical)
        if key in explicit:
            raise RecordError("Conflicting explicit edition reader links")
        explicit[key] = entry
    orders = {ref: i for i, ref in enumerate(anchors)}
    baseline = {}
    for entry in mapping["ranges"]:
        if stream not in entry["stream_keys"]:
            continue
        first = orders.get(_reader_ref(entry["first"], canonical))
        last = orders.get(_reader_ref(entry["last"], canonical))
        if first is None or last is None or first > last:
            raise RecordError("Invalid checked edition reader range")
        for ref in anchors[first : last + 1]:
            key = (ref, "numbered_text")
            if key in baseline:
                raise RecordError("Overlapping checked edition reader ranges")
            baseline[key] = {
                **entry,
                "status": "exact",
                "spans": [{"native_ref": ref}],
            }
    if baseline.keys() & explicit.keys():
        raise RecordError("Explicit edition reader link overlaps a checked range")
    return {**baseline, **explicit}


def _resolve_link(entry, ref, role, native, book, canonical, pieces):
    status = entry["status"]
    basis = _basis(entry)
    spans = entry["spans"]
    if status in ("missing", "ambiguous", "unresolved"):
        if spans or not entry.get("reason"):
            raise RecordError("Invalid explicit edition reader gap")
        piece = pieces[ref]
        pieces[ref] += 1
        gaps = [ReaderGap(ref, role, piece, status, entry["reason"], basis)]
        # Phase-one alignment rows without Rahlfs use the missing reader
        # verse's own reference. Preserve that alternative evidence without
        # pretending it supplies the missing base reading.
        target = native.get(_native_key(ref, book, canonical))
        if (
            status != "missing"
            or role != "numbered_text"
            or target is None
            or target.coverage_state != "partial"
        ):
            return [], gaps
        alternative = replace(
            target,
            scheme="nrsva/1",
            reference_key=ref,
            reference_ordinal=reader_orders()[ref],
            reader_role=role,
            mapping_state="partial",
            mapping_basis=_basis(
                {
                    "evidence": "Retained alternative-only alignment rows",
                    "base_gap": entry,
                }
            ),
            piece=pieces[ref],
        )
        pieces[ref] += 1
        return [alternative], gaps
    if not spans or status not in (
        "exact",
        "partial",
        "reordered",
        "composite",
        "disputed",
    ):
        raise RecordError("Unsupported checked edition reader correspondence")
    result = []
    for span in spans:
        if set(span) != {"native_ref"}:
            raise RecordError("Edition map part needs explicit checked word boundaries")
        key = _native_key(span["native_ref"], book, canonical)
        target = native.get(key)
        if target is None or target.coverage_state != "available":
            raise RecordError("Checked edition map lacks its base native wording")
        # The approved catalogue extensions attach native verse-zero titles
        # to their first numbered verse. Keep those pieces distinct.
        part_role = role
        if (
            canonical in ("PsSol", "Odes")
            and key.endswith(".0")
            and key.split(".")[1] == ref.split(".")[1]
        ):
            part_role = "superscription"
        result.append(
            replace(
                target,
                scheme="nrsva/1",
                reference_key=ref,
                reference_ordinal=reader_orders()[ref],
                reader_role=part_role,
                mapping_state=status,
                mapping_basis=basis,
                piece=pieces[ref],
            )
        )
        pieces[ref] += 1
    return result, []


def mapped_locators(documentation, book, locators):
    """Build checked reader links; retain all native ranges independently."""
    mapping, stream, canonical, anchors = _checked_map(documentation, book)
    native = {
        item.native_identity: item for item in locators if item.reader_role == "native"
    }
    if not native:
        raise RecordError("Edition map has no native ranges")
    links = _declared_links(mapping, stream, anchors, canonical)
    result, gaps, pieces = list(native.values()), [], Counter()
    for (ref, role), entry in sorted(
        links.items(),
        key=lambda item: (reader_orders()[item[0][0]], item[0][1] != "superscription"),
    ):
        rows, missing = _resolve_link(entry, ref, role, native, book, canonical, pieces)
        result.extend(rows)
        gaps.extend(missing)
    return tuple(result), tuple(gaps)
