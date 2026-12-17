import {parseLabel} from './labels.ts';
import {createNativeResolver, readerLabels} from './scheme-map.ts';
import type {MapLine, VerseList} from './scheme-map.ts';

export interface Reference {
  s: string;
  n: string | [string, string];
}
export type SchemeMaps = ReadonlyMap<string, readonly MapLine[]>;
export type Interval = [chapter: string, from: string, to: string];

export function chapterOf(label: string): string {
  const {book, chapter} = parseLabel(label);
  return `${book}.${chapter}`;
}

export function verseOf(label: string): string {
  const {verse} = parseLabel(label);
  if (verse === undefined) throw new Error('Expected verse label: ' + label);
  return verse;
}

function qualified(label: string, fallback: string): [string, string] {
  const colon = label.indexOf(':');
  return colon < 0
    ? [fallback, label]
    : [label.slice(0, colon), label.slice(colon + 1)];
}

export function schemeLines(
  scheme: string,
  maps: SchemeMaps,
): readonly MapLine[] {
  if (scheme === 'nrsva') return [];
  const lines = maps.get(scheme);
  if (!lines) throw new Error('Missing scheme map: ' + scheme);
  return lines;
}

function readerRuns(
  readers: readonly string[],
  matched: ReadonlySet<number>,
): Interval[] {
  const intervals: Interval[] = [];
  let previous = -2;
  for (const i of [...matched].sort((a, b) => a - b)) {
    const reader = readers[i];
    const ch = chapterOf(reader);
    const v = verseOf(reader);
    if (i === previous + 1 && intervals.at(-1)?.[0] === ch)
      intervals[intervals.length - 1][2] = v;
    else intervals.push([ch, v, v]);
    previous = i;
  }
  return intervals;
}

/** Reuse the map resolution and reader order throughout a source build. */
export function createIntervalResolver(maps: SchemeMaps, list: VerseList) {
  const readers = readerLabels(list);
  const rank = new Map(readers.map((label, i) => [label, i]));
  const resolvers = new Map<string, ReturnType<typeof createNativeResolver>>();
  return (label: Reference['n'], fallback: string): Interval[] => {
    const [a, b] = typeof label === 'string' ? [label, label] : label;
    const [scheme, from] = qualified(a, fallback);
    const [endScheme, to] = qualified(b, scheme);
    if (scheme !== endScheme) throw new Error('Reference crosses schemes');
    if (!resolvers.has(scheme))
      resolvers.set(
        scheme,
        createNativeResolver(schemeLines(scheme, maps), list),
      );
    const resolved = resolvers.get(scheme)!(from, to);
    if (!resolved.length)
      throw new Error('Reference has no known native label');
    const matched = new Set<number>();
    for (const item of resolved)
      for (const {r} of item.lines) {
        if (r === null) continue;
        const i = rank.get(r);
        if (i === undefined)
          throw new Error('Map references a label outside the reader list');
        matched.add(i);
      }
    const intervals: Interval[] = [];
    intervals.push(...readerRuns(readers, matched));
    let previousChapter = '';
    for (const item of resolved) {
      if (!item.lines.every(line => line.r === null)) {
        previousChapter = '';
        continue;
      }
      const ch = scheme + ':' + chapterOf(item.native);
      const v = verseOf(item.native);
      if (previousChapter === ch) intervals[intervals.length - 1][2] = v;
      else intervals.push([ch, v, v]);
      previousChapter = ch;
    }
    return intervals;
  };
}

export function referenceIntervals(
  label: Reference['n'],
  fallback: string,
  maps: SchemeMaps,
  list: VerseList,
): Interval[] {
  return createIntervalResolver(maps, list)(label, fallback);
}

export function intervalLabels(interval: Interval): string | [string, string] {
  const [chapter, from, to] = interval;
  const first = chapter + '.' + from;
  return from === to ? first : [first, chapter + '.' + to];
}
