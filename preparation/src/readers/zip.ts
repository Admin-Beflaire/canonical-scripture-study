/** Read a ZIP archive through its central directory (stored or deflated members). */
import {inflateRawSync} from 'node:zlib';
import {OpError} from '../errors.ts';

/** The members of an archive in directory order, each decompressed only when read. */
export function* zipMembers(
  archive: Uint8Array,
  name: string,
): Generator<[string, () => Uint8Array]> {
  const view = new DataView(
    archive.buffer,
    archive.byteOffset,
    archive.byteLength,
  );
  let end = archive.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0)
    throw new OpError('spec', 'Input is not a ZIP archive', [
      {at: name, detail: 'no end of central directory'},
    ]);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) break;
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const skip =
      nameLength +
      view.getUint16(at + 30, true) +
      view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const member = decoder.decode(
      archive.subarray(at + 46, at + 46 + nameLength),
    );
    yield [
      member,
      () => {
        const start =
          local +
          30 +
          view.getUint16(local + 26, true) +
          view.getUint16(local + 28, true);
        const data = archive.subarray(start, start + size);
        if (method === 0) return data;
        if (method === 8) return inflateRawSync(data);
        throw new OpError('spec', `Unsupported ZIP compression ${method}`, [
          {at: member, detail: 'member'},
        ]);
      },
    ];
    at += 46 + skip;
  }
}

/** Read one named member. */
export function zipMember(archive: Uint8Array, name: string): Uint8Array {
  for (const [member, data] of zipMembers(archive, name))
    if (member === name) return data();
  throw new OpError('spec', 'ZIP archive lacks its declared member', [
    {at: name, detail: 'member missing'},
  ]);
}
