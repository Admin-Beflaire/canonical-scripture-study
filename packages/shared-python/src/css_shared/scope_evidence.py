"""Exact UTF-8 ranges and immutable checked-record dependency identities."""

from functools import cache
import hashlib
import json
import re

from .references import _identifier, _root, _safe_integer, assert_reference


def _boundary(data, offset):
    return offset == len(data) or data[offset] & 0xC0 != 0x80


def extract_utf8_range(text, byte_offset, byte_length):
    """Extract exact UTF-8 bytes from scalar text without normalization."""
    if not isinstance(text, str):
        raise ValueError("Invalid Unicode scalar text")
    data = text.encode("utf-8")
    if (
        not _safe_integer(byte_offset)
        or not _safe_integer(byte_length)
        or byte_offset < 0
        or byte_length < 0
        or byte_offset > len(data)
        or byte_length > len(data) - byte_offset
    ):
        raise ValueError("UTF-8 range out of bounds")
    start = int(byte_offset)
    end = start + int(byte_length)
    if not _boundary(data, start) or not _boundary(data, end):
        raise ValueError("UTF-8 range splits a scalar")
    return data[start:end].decode("utf-8")


@cache
def _definitions():
    return json.loads(
        (_root() / "schemas/scope-evidence.v1.schema.json").read_text(
            encoding="utf-8"
        )
    )["$defs"]


def dependency_id(basis):
    """Hash the checked record basis, excluding generation and this identity."""
    defs = _definitions()
    if not isinstance(basis, dict) or set(basis) != set(
        defs["dependency_basis"]["required"]
    ):
        raise ValueError("Invalid dependency basis")
    identifiers_valid = all(
        _identifier(basis[key])
        for key in ("source_revision_id", "coordinate_version", "format")
    )
    digests_valid = all(
        isinstance(basis[key], str) and re.fullmatch(defs["digest"]["pattern"], basis[key])
        for key in ("input_method_digest", "record_digest")
    )
    if not identifiers_valid or not digests_valid:
        raise ValueError("Invalid dependency basis")
    # The declared keys are ASCII and all values are scalar strings.
    canonical = json.dumps(
        basis, sort_keys=True, ensure_ascii=False, separators=(",", ":")
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def assert_reader_mapping_basis(mapping):
    """Check exact target attribution after validating the declared link shape."""
    for target in mapping["targets"]:
        assert_reference(target)
        if (
            target["source_revision_id"] != mapping["source_revision_id"]
            or target["coordinate_version"] != mapping["coordinate_version"]
        ):
            raise ValueError("Reader mapping basis mismatch")
