"""Common contract helpers; no application or storage execution."""

from .references import (
    assert_reference,
    extract_scalar_segments,
    parse_reference,
    serialize_reference,
)
from .versification import mappings_for
from .scope_evidence import (
    assert_reader_mapping_basis,
    dependency_id,
    extract_utf8_range,
)

from .direct_positions import decode_positions, position_pages

__all__ = [
    "assert_reference",
    "extract_scalar_segments",
    "parse_reference",
    "serialize_reference",
    "mappings_for",
    "assert_reader_mapping_basis",
    "dependency_id",
    "extract_utf8_range",
    "decode_positions",
    "position_pages",
]
