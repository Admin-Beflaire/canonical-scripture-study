/**
 * The passage plan (Study MCP §2.4–§2.5): per reference and source the
 * requested verses with correspondences and units, gaps, partly covered
 * verses, and the logical ranges to read, from L2/L3 rows and map sections.
 */
import {
  compareLabels,
  textKey,
  type Block,
  type Heading,
  type MapLine,
} from '@css/contracts/src/data/index.ts';
import type {Row} from '../db.ts';
import type {Range} from '../evidence.ts';
import {READER_ORDER, inReaderOrder, runs, within, type Ref} from '../refs.ts';
import {sourceOf, type Source} from './common.ts';

export type Corr = (string | number)[];
export type Req = [native: string, corr: Corr[] | null, unit: string | null];

export interface Span extends Range {
  chapter: string;
  units: string[];
  /** Row and entry index of a verse address, to join consecutive verses with their headings. */
  entry?: [string, number];
}

export interface Text {
  source: Source;
  req: Req[];
  gaps: [string, string][];
  part: [string, unknown][];
  spans: Span[];
  /** Requested native verses: word ranges of a partial request, or null for the whole verse. */
  requested: Map<string, [number, number][] | null>;
  needsHeading: boolean;
  heading?: Span;
  firstLabel?: string;
}

export interface Passage {
  ref: Ref;
  texts: Map<number, Text>;
  map?: [string, unknown[]][];
  unmapped?: string[];
  none?: string[];
}

interface Packed {
  source: Source;
  ch: string;
  kind: 'b' | 'n' | 'r';
  u: Block[];
  h: Heading[];
  v: unknown[][];
}

export function unpack(row: Row): Packed {
  const value = JSON.parse(String(row.v)) as Omit<Packed, 'source'>;
  return {
    ...value,
    source: sourceOf(row),
    ch: String(row.ch),
    kind: row.passage_kind as Packed['kind'],
  };
}

/** Rows by source number, each source's rows in chapter order. */
export function bySource(rows: readonly Packed[]): Packed[][] {
  const groups = new Map<number, Packed[]>();
  for (const row of rows) {
    if (!groups.has(row.source.no)) groups.set(row.source.no, []);
    groups.get(row.source.no)!.push(row);
  }
  return [...groups.values()].map(group =>
    group.sort((a, b) => compareLabels(a.ch, b.ch)),
  );
}

function text(passage: Passage, source: Source): Text {
  if (!passage.texts.has(source.no))
    passage.texts.set(source.no, {
      source,
      req: [],
      gaps: [],
      part: [],
      spans: [],
      requested: new Map(),
      needsHeading: false,
    });
  return passage.texts.get(source.no)!;
}

function addReq(
  t: Text,
  native: string,
  corr: Corr | null,
  unit: string | null,
) {
  const existing = t.req.find(r => r[0] === native);
  if (!existing) t.req.push([native, corr ? [corr] : null, unit]);
  else if (corr && existing[1]) existing[1].push(corr);
  const span =
    corr && corr.length === 3 ? ([corr[1], corr[2]] as [number, number]) : null;
  const previous = t.requested.get(native);
  if (previous === null || (t.requested.has(native) && !span)) {
    t.requested.set(native, null);
    return;
  }
  t.requested.set(native, span ? [...(previous ?? []), span] : null);
}

function addVerse(
  t: Text,
  row: Packed,
  entry: number,
  address: [chapter: string, offset: number, length: number],
  block: number | null,
  context: boolean,
) {
  const unit = block === null ? null : row.u[block];
  if (context && unit) {
    for (const [chapter, offset, length] of unit[1])
      t.spans.push({
        key: textKey(t.source.id, chapter),
        offset,
        length,
        chapter,
        units: [unit[0]],
      });
    return;
  }
  const [chapter, offset, length] = address;
  t.spans.push({
    key: textKey(t.source.id, chapter),
    offset,
    length,
    chapter,
    units: unit ? [unit[0]] : [],
    entry: [`${row.source.no}:${row.ch}:${row.kind}`, entry],
  });
  t.needsHeading = true;
}

/** The heading anchor in force: the row's last `h` entry at or before the first requested verse. */
function anchor(t: Text, row: Packed, first: string) {
  if (t.firstLabel !== undefined) return;
  t.firstLabel = first;
  const h = row.h
    .filter(([c, v]) => compareLabels(`${c}.${v}`, first) <= 0)
    .at(-1);
  if (h)
    t.heading = {
      key: textKey(t.source.id, h[0]),
      offset: h[2],
      length: h[3],
      chapter: h[0],
      units: [],
    };
}

const unitOf = (row: Packed, block: number | null) =>
  block === null || block === undefined ? null : row.u[block][0];

/** Reader rows (`b`, `r`) of one reader request; returns the reader verses each source holds. */
export function collectReader(
  passage: Passage,
  rows: readonly Packed[],
  wanted: (reader: string) => boolean,
  context: boolean,
): Map<number, Set<string>> {
  const held = new Map<number, Set<string>>();
  for (const group of bySource(rows))
    for (const row of group) {
      for (const [i, entry] of row.v.entries()) {
        const reader = `${row.ch}.${String(entry[0])}`;
        if (!wanted(reader)) continue;
        const t = text(passage, row.source);
        if (!held.has(row.source.no)) held.set(row.source.no, new Set());
        held.get(row.source.no)!.add(reader);
        if (row.kind === 'b') {
          const [, offset, length, block] = entry as [
            string,
            number,
            number,
            number | null,
          ];
          anchor(t, row, reader);
          addReq(t, reader, null, unitOf(row, block));
          addVerse(t, row, i, [row.ch, offset, length], block, context);
          continue;
        }
        const [, segments, lacking] = entry as [
          string,
          unknown[][],
          unknown[]?,
        ];
        for (const [j, segment] of segments.entries()) {
          const [ch, v, offset, length, block, ...span] = segment as [
            string,
            string,
            number,
            number,
            number | null,
            ...number[],
          ];
          const native = `${ch}.${v}`;
          anchor(t, row, native);
          addReq(t, native, [reader, ...span], unitOf(row, block));
          addVerse(t, row, i * 1000 + j, [ch, offset, length], block, context);
        }
        if (lacking) t.part.push([reader, lacking]);
      }
    }
  return held;
}

/** Native rows (`b`, `n`) of one native reference; returns the native verses each source holds. */
export function collectNative(
  passage: Passage,
  rows: readonly Packed[],
  ref: Ref,
  context: boolean,
): Map<number, Set<string>> {
  const held = new Map<number, Set<string>>();
  for (const group of bySource(rows))
    for (const row of group)
      for (const [i, entry] of row.v.entries()) {
        const [verse, offset, length, block, corr] = entry as [
          string,
          number,
          number,
          number | null,
          Corr[]?,
        ];
        const native = `${row.ch}.${verse}`;
        if (!within(ref, native)) continue;
        const t = text(passage, row.source);
        if (!held.has(row.source.no)) held.set(row.source.no, new Set());
        held.get(row.source.no)!.add(native);
        anchor(t, row, native);
        t.req.push([
          native,
          row.kind === 'b' ? null : (corr ?? []),
          unitOf(row, block),
        ]);
        t.requested.set(native, null);
        addVerse(t, row, i, [row.ch, offset, length], block, context);
      }
  return held;
}

/** Reader gaps: the requested NRSVA verses a source lacks, as runs. */
export function readerGaps(
  t: Text,
  requested: readonly string[],
  held: Set<string> | undefined,
) {
  t.gaps.push(
    ...runs(
      requested.filter(v => !held?.has(v)),
      READER_ORDER,
    ),
  );
}

/**
 * Native verses no source of the scheme holds, resolved through the map:
 * the reader verses to read, `map` and `unmapped`.
 */
export function throughMap(
  passage: Passage,
  natives: readonly string[],
  lines: readonly MapLine[],
  resolved: ReadonlyMap<string, MapLine[] | {r: string}[]>,
): string[] {
  const readers = new Set<string>();
  const unmapped: string[] = [];
  for (const native of natives) {
    const targets = (resolved.get(native) ?? []).filter(l => l.r !== null);
    if (!targets.length) unmapped.push(native);
    for (const line of targets) readers.add(line.r!);
  }
  const ordered = inReaderOrder(readers);
  const map = ordered.flatMap(reader => {
    const contributions = lines.filter(line => line.r === reader);
    return contributions.length
      ? [
          [
            reader,
            contributions.map(l => (l.i === undefined ? [l.n] : [l.n, l.i])),
          ] as [string, unknown[]],
        ]
      : [];
  });
  if (map.length) passage.map = map;
  if (unmapped.length) passage.unmapped = unmapped;
  return ordered;
}

/** Order the spans by chapter and offset and merge overlapping, touching or consecutive verse addresses. */
export function finish(t: Text) {
  const spans = [
    ...(t.needsHeading && t.heading ? [t.heading] : []),
    ...t.spans,
  ].sort((a, b) => compareLabels(a.chapter, b.chapter) || a.offset - b.offset);
  const merged: Span[] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    const consecutive =
      last?.entry &&
      span.entry &&
      last.entry[0] === span.entry[0] &&
      span.entry[1] === last.entry[1] + 1;
    if (
      last &&
      last.key === span.key &&
      (span.offset <= last.offset + last.length || consecutive)
    ) {
      last.length =
        Math.max(last.offset + last.length, span.offset + span.length) -
        last.offset;
      last.units = [...new Set([...last.units, ...span.units])];
      last.entry = span.entry;
    } else merged.push({...span});
  }
  t.spans = merged;
}
