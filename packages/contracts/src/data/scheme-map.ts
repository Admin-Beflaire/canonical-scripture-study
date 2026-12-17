import {parseLabel, compareLabels, comparePart} from './labels.ts';

/** A map line that is not the default (§2.10). */
export interface MapLine {
  n: string;
  i?: number;
  nw?: [number, number];
  r: string | null;
  by?: string;
}

/** NRSVA verse list: per book, chapter labels with their verse labels in order. */
export type VerseList = Record<string, [chapter: string, verses: string[]][]>;

export interface Resolved {
  native: string;
  lines: Pick<MapLine, 'i' | 'nw' | 'r' | 'by'>[];
}

/** Every verse label of the list, in canonical order. */
export function readerLabels(list: VerseList): string[] {
  return Object.entries(list).flatMap(([book, chapters]) =>
    chapters.flatMap(([chapter, verses]) =>
      verses.map(verse => `${book}.${chapter}.${verse}`),
    ),
  );
}

function inRange(label: string, from: string, to: string): boolean {
  const l = parseLabel(label);
  const a = parseLabel(from);
  const b = parseLabel(to);
  const lower =
    a.verse === undefined
      ? l.book === a.book && comparePart(l.chapter, a.chapter) >= 0
      : compareLabels(from, label) <= 0;
  const upper =
    b.verse === undefined
      ? l.book === b.book && comparePart(l.chapter, b.chapter) <= 0
      : compareLabels(label, to) <= 0;
  return lower && upper;
}

/** Every known native label in scheme order. */
export function nativeLabels(
  lines: readonly MapLine[],
  list: VerseList,
): string[] {
  const claimed = new Set(lines.map(line => line.r));
  const native = new Set(lines.map(line => line.n));
  for (const label of readerLabels(list))
    if (!native.has(label) && !claimed.has(label)) native.add(label);
  return [...native].sort(compareLabels);
}

/** Prepare the accepted map resolution once for a batch of references. */
export function createNativeResolver(
  lines: readonly MapLine[],
  list: VerseList,
) {
  const native = nativeLabels(lines, list);
  const byNative = new Map<string, Resolved['lines']>();
  for (const {n, i, nw, r, by} of lines) {
    if (!byNative.has(n)) byNative.set(n, []);
    byNative.get(n)!.push({i, nw, r, by});
  }
  return (from: string, to: string = from): Resolved[] => {
    // Locate the lower bound without scanning the full inventory for each reference.
    let low = 0;
    let high = native.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (compareLabels(native[mid], from) < 0) low = mid + 1;
      else high = mid;
    }
    const result: Resolved[] = [];
    const upper = parseLabel(to);
    for (let i = low; i < native.length; i++) {
      const label = native[i];
      const parsed = parseLabel(label);
      const comparable =
        upper.verse === undefined ? `${parsed.book}.${parsed.chapter}` : label;
      if (compareLabels(comparable, to) > 0) break;
      if (inRange(label, from, to))
        result.push({
          native: label,
          lines: byNative.get(label) ?? [{r: label}],
        });
    }
    return result;
  };
}

/**
 * Resolve a native verse, range or chapter (`from`..`to`; equal for one) to
 * reader verses from the map alone. Only map lines and unclaimed NRSVA labels
 * contribute; nothing is added beyond the map and its default.
 */
export function resolveNative(
  lines: readonly MapLine[],
  list: VerseList,
  from: string,
  to: string = from,
): Resolved[] {
  return createNativeResolver(lines, list)(from, to);
}
