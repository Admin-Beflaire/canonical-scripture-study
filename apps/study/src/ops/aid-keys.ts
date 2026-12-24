/**
 * How the identifiers of the texts lead to language-aid articles. The aids
 * explain each part of a joined morphology code on its own, and some know only
 * the plain Strong's number of a word the texts tag with an extended one.
 */
import {entryKey} from '@css/contracts/src/data/index.ts';
import type {Row} from '../db.ts';

/** `HR/Ncfsa` is `HR` and `HNcfsa`: the language letter is written once; Greek joins codes with `+`. */
export function codeParts(key: string): string[] {
  const colon = key.indexOf(':') + 1;
  const [ns, code] = [key.slice(0, colon), key.slice(colon)];
  if (ns === 'morph-grk:') return code.split('+').map(part => ns + part);
  if (ns !== 'morph-heb:') return [key];
  return code.split(/[/\\]/).map((part, i) => ns + (i ? code[0] : '') + part);
}

/** `strong:H7225` for `strong:H7225G`; null for a number without a letter. */
const plainNumber = (key: string) =>
  key.match(/^(strong:[HG]\d{4,5})[A-Za-z]$/)?.[1] ?? null;

/** The keys to look up for the requested ones, in window order. */
export interface AidKeys {
  order: string[];
  /** Looked-up key → the requested key as given. */
  given: Map<string, string>;
  /** Plain number that nobody requested → the extended numbers it stands in for. */
  standsFor: Map<string, string[]>;
}

/** Normalize requested keys; throws for a key without a registered namespace. */
export function aidKeys(
  keys: readonly string[],
  refuse: (key: string) => Error,
): AidKeys {
  const given = new Map<string, string>();
  for (const key of keys) {
    let normal: string;
    try {
      normal = entryKey(key);
    } catch {
      throw refuse(key);
    }
    const parts = codeParts(normal);
    for (const part of parts)
      if (!given.has(part)) given.set(part, parts.length > 1 ? part : key);
  }
  const standsFor = new Map<string, string[]>();
  const order: string[] = [];
  for (const key of given.keys()) {
    order.push(key);
    const plain = plainNumber(key);
    if (!plain || given.has(plain)) continue;
    if (!standsFor.has(plain)) order.push(plain);
    standsFor.set(plain, [...(standsFor.get(plain) ?? []), key]);
  }
  return {order, given, standsFor};
}

/**
 * Keep a stand-in row only for a source without an article for one of its
 * extended numbers. `first` holds the rows of page 0, where every key a source
 * has is found.
 */
export function selectRows(
  {order, given, standsFor}: AidKeys,
  rows: readonly Row[],
  first: readonly Row[],
) {
  const has = new Set(first.map(row => `${row.source_no} ${row.k}`));
  const lacking = (row: Row) =>
    standsFor
      .get(String(row.k))!
      .filter(key => !has.has(`${row.source_no} ${key}`));
  const kept = rows.filter(
    row => !standsFor.has(String(row.k)) || lacking(row).length,
  );
  const found = new Set(
    kept.flatMap(row =>
      standsFor.has(String(row.k)) ? lacking(row) : [String(row.k)],
    ),
  );
  const position = new Map(order.map((key, i) => [key, i]));
  kept.sort(
    (a, b) =>
      position.get(String(a.k))! - position.get(String(b.k))! ||
      Number(a.source_no) - Number(b.source_no),
  );
  return {
    rows: kept,
    position: (row: Row) => position.get(String(row.k))!,
    missing: [...given].flatMap(([key, asGiven]) =>
      found.has(key) || found.has(plainNumber(key) ?? key) ? [] : [asGiven],
    ),
  };
}
