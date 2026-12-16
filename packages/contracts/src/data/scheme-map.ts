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
function listed(list: VerseList): string[] {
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
  const claimed = new Set(lines.map(line => line.r));
  const listedNative = new Set(lines.map(line => line.n));
  const native = new Set([
    ...listedNative,
    ...listed(list).filter(
      label => !listedNative.has(label) && !claimed.has(label),
    ),
  ]);
  return [...native]
    .filter(label => inRange(label, from, to))
    .sort(compareLabels)
    .map(label => ({
      native: label,
      lines: listedNative.has(label)
        ? lines
            .filter(line => line.n === label)
            .map(({i, nw, r, by}) => ({i, nw, r, by}))
        : [{r: label}],
    }));
}
