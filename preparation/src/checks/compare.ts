/** Reusable comparisons for source checks (Source Preparation §2.4). */
import {readRecords} from '@css/contracts/src/data/index.ts';
import type {Rec} from '../context.ts';
import type {Item} from '../errors.ts';

const anchor = (record: Rec) => String(record.r ?? record.id ?? '?');

/** The first differing word of two verse records, as a word position. */
function located(expected: Rec, stored: Rec): string {
  const a = (expected.w ?? []) as unknown[];
  const b = (stored.w ?? []) as unknown[];
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    if (JSON.stringify(a[i]) !== JSON.stringify(b[i]))
      return `${anchor(expected)}.${i}`;
  return anchor(expected);
}

function records(bytes: Uint8Array | undefined): Rec[] | string {
  if (!bytes) return [];
  try {
    return readRecords(bytes).map(line => line.record);
  } catch (error) {
    return (error as Error).message;
  }
}

/**
 * Exact equality of the expected evidence (inputs mapped by the current
 * specification, with the preserved records) and the stored objects: object
 * set, record order and every retained value, located by label, id or word.
 */
export function compareEvidence(
  expected: ReadonlyMap<string, Uint8Array>,
  stored: ReadonlyMap<string, Uint8Array>,
): Item[] {
  const items: Item[] = [];
  for (const key of stored.keys())
    if (!expected.has(key))
      items.push({at: key, detail: 'stored object not in the specification'});
  for (const [key, bytes] of expected) {
    const want = records(bytes);
    const have = records(stored.get(key));
    if (!stored.has(key)) {
      items.push({at: key, detail: 'object missing'});
      continue;
    }
    if (typeof want === 'string' || typeof have === 'string') {
      items.push({
        at: key,
        detail: `unreadable object: ${String(typeof have === 'string' ? have : want)}`,
      });
      continue;
    }
    if (want.length !== have.length)
      items.push({
        at: key,
        detail: `${have.length} records stored, ${want.length} expected`,
      });
    for (let i = 0; i < Math.min(want.length, have.length); i++)
      if (JSON.stringify(want[i]) !== JSON.stringify(have[i]))
        items.push({
          at: located(want[i], have[i]),
          detail: 'stored record differs from the input',
        });
  }
  return items;
}

/** Equal counts per key, such as words per verse; for adapter checks. */
export function compareCounts(
  what: string,
  expected: ReadonlyMap<string, number>,
  stored: ReadonlyMap<string, number>,
): Item[] {
  const items: Item[] = [];
  for (const key of new Set([...expected.keys(), ...stored.keys()])) {
    const want = expected.get(key) ?? 0;
    const have = stored.get(key) ?? 0;
    if (want !== have)
      items.push({
        at: key,
        detail: `${have} ${what} stored, ${want} in the input`,
      });
  }
  return items;
}
