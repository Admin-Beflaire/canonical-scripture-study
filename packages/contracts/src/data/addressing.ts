export class AddressError extends Error {}

export type AddressKind = 'verse' | 'heading' | 'record';

/** `[offset, length]` in bytes of an evidence object; the object is named by the index row. */
export type Address = readonly [offset: number, length: number];

interface Line {
  offset: number;
  length: number;
  record: Record<string, unknown>;
}

const decoder = new TextDecoder('utf-8', {fatal: true});

/** Split an object into its records, refusing anything but `record\n` lines. */
export function readRecords(bytes: Uint8Array): Line[] {
  const lines: Line[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    const end = bytes.indexOf(0x0a, offset);
    if (end < 0) throw new AddressError('Object does not end with a newline');
    if (end === offset) throw new AddressError('Object has a blank line');
    let record: unknown;
    try {
      record = JSON.parse(decoder.decode(bytes.subarray(offset, end)));
    } catch (error) {
      throw new AddressError(`Invalid object record at byte ${offset}`, {
        cause: error,
      });
    }
    if (record === null || typeof record !== 'object' || Array.isArray(record))
      throw new AddressError('A line is not a record');
    lines.push({
      offset,
      length: end + 1 - offset,
      record: record as Record<string, unknown>,
    });
    offset = end + 1;
  }
  return lines;
}

const named = (line: Line, kind: AddressKind, id: string) =>
  kind === 'record'
    ? line.record.id === id
    : line.record.r === id &&
      line.record.k === (kind === 'heading' ? 'h' : undefined);

/**
 * The address the index must name for a label or `id`: a verse with its `t`
 * records, every `h` record of a heading anchor, or a single article or relation.
 */
export function addressFor(
  bytes: Uint8Array,
  kind: AddressKind,
  id: string,
): Address {
  const lines = readRecords(bytes);
  const first = lines.findIndex(line => named(line, kind, id));
  if (first < 0) throw new AddressError(`No ${kind} record for ${id}`);
  return spanAt(lines, first, kind, id).address;
}

function spanAt(
  lines: readonly Line[],
  first: number,
  kind: AddressKind,
  id: string,
) {
  let last = first;
  while (
    kind !== 'record' &&
    last + 1 < lines.length &&
    (kind === 'heading'
      ? named(lines[last + 1], kind, id)
      : lines[last + 1].record.k === 't')
  ) {
    if (kind === 'verse' && lines[last + 1].record.r !== id)
      throw new AddressError(`Trailing record after ${id} names another verse`);
    last++;
  }
  const start = lines[first].offset;
  return {
    last,
    address: [
      start,
      lines[last].offset + lines[last].length - start,
    ] as Address,
  };
}

/** Address every text anchor in one pass of the final object bytes. */
export function textAddresses(bytes: Uint8Array): {
  kind: 'heading' | 'verse';
  record: Record<string, unknown>;
  address: Address;
}[] {
  const lines = readRecords(bytes);
  const result: {
    kind: 'heading' | 'verse';
    record: Record<string, unknown>;
    address: Address;
  }[] = [];
  const seen = new Set<string>();
  for (let first = 0; first < lines.length;) {
    const {record} = lines[first];
    const id = record.r;
    if (typeof id !== 'string' || (record.k !== undefined && record.k !== 'h'))
      throw new AddressError('Invalid text anchor');
    const kind = record.k === 'h' ? 'heading' : 'verse';
    const key = kind + ':' + id;
    if (seen.has(key)) throw new AddressError('Duplicate text anchor: ' + id);
    seen.add(key);
    const {last, address} = spanAt(lines, first, kind, id);
    if (
      kind === 'heading' &&
      (!lines[last + 1] || !named(lines[last + 1], 'verse', id))
    )
      throw new AddressError('Heading does not precede its verse: ' + id);
    result.push({kind, record, address});
    first = last + 1;
  }
  return result;
}

/** Check an index address against the final object bytes (§2.8). */
export function verifyAddress(
  bytes: Uint8Array,
  address: Address,
  kind: AddressKind,
  id: string,
): void {
  const [offset, length] = addressFor(bytes, kind, id);
  if (address[0] !== offset || address[1] !== length)
    throw new AddressError(`Address for ${id} does not cover its records`);
}
