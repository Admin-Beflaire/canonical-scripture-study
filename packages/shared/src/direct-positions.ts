/** direct-positions/1, five unsigned big-endian 32-bit coordinates. */
export type DirectPosition = [number, number, number, number, number];

const POSITION_BYTES = 20;
const MAX_PAGE_HITS = 4096;

function comparePosition(a: DirectPosition, b: DirectPosition): number {
  return (
    a[0] - b[0] ||
    a[1] - b[1] ||
    a[2] - b[2] ||
    a[3] - b[3] ||
    a[4] - b[4]
  );
}

/** Decode one checked page; the caller checks namespace, basis and page boundaries. */
export function decodePositions(
  bytes: Uint8Array,
  hitCount: number,
): DirectPosition[] {
  if (
    !Number.isSafeInteger(hitCount) ||
    hitCount < 1 ||
    hitCount > MAX_PAGE_HITS ||
    bytes.length !== hitCount * POSITION_BYTES
  ) {
    throw new Error('Invalid direct position page');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const positions: DirectPosition[] = [];
  for (let offset = 0; offset < bytes.length; offset += POSITION_BYTES) {
    const position: DirectPosition = [
      view.getUint32(offset),
      view.getUint32(offset + 4),
      view.getUint32(offset + 8),
      view.getUint32(offset + 12),
      view.getUint32(offset + 16),
    ];
    const previous = positions.at(-1);
    if (previous && comparePosition(previous, position) >= 0)
      throw new Error('Unordered or duplicate direct positions');
    positions.push(position);
  }
  return positions;
}
