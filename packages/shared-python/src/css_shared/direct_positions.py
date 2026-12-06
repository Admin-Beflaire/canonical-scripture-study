"""Versioned numeric occurrence pages shared by preparation and Study."""

from struct import Struct

POSITION = Struct(">IIIII")
MAX_PAGE_HITS = 4096


def position_pages(positions, page_hits):
    """Deduplicate analysis hits, sort by native position and pack bounded pages."""
    if type(page_hits) is not int or not 1 <= page_hits <= MAX_PAGE_HITS:
        raise ValueError("Invalid direct position page size")
    ordered = sorted(set(tuple(position) for position in positions))
    for start in range(0, len(ordered), page_hits):
        page = ordered[start : start + page_hits]
        yield b"".join(POSITION.pack(*position) for position in page)


def decode_positions(data, hit_count):
    """Reject malformed or noncanonical direct-positions/1 pages."""
    if (
        type(hit_count) is not int
        or not 1 <= hit_count <= MAX_PAGE_HITS
        or len(data) != hit_count * POSITION.size
    ):
        raise ValueError("Invalid direct position page")
    positions = tuple(POSITION.iter_unpack(data))
    if any(a >= b for a, b in zip(positions, positions[1:], strict=False)):
        raise ValueError("Unordered or duplicate direct positions")
    return positions
