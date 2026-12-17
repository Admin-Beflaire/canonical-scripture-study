import {textAddresses} from './addressing.ts';
import type {Address} from './addressing.ts';
import {compareLabels, comparePart} from './labels.ts';
import {chapterOf, verseOf} from './reference-intervals.ts';
import {readerLabels} from './scheme-map.ts';
import type {MapLine, VerseList} from './scheme-map.ts';
import type {Unit} from './literary-units.ts';
import type {TextPart} from './paged-rows.ts';
import {packed} from './index-rows.ts';
import type {
  Block,
  ChapterAddress,
  Correspondence,
  Heading,
  NativeVerse,
  PassageRow,
  PassageValue,
  ReaderVerse,
  Segment,
  WordSpan,
} from './index-rows.ts';

interface Located {
  label: string;
  address: Address;
  heading?: Heading;
  block?: Block;
  words: number;
}
export interface FragmentSpan {
  n: string;
  i: number;
  r: string | null;
  nw: WordSpan;
  tok: string;
}
interface PassageOptions {
  sourceNo: number;
  parts: readonly TextPart[];
  map: readonly MapLine[];
  list: VerseList;
  units?: readonly Unit[];
  mapTokenization?: string;
  tokenization?: string;
  spans?: readonly FragmentSpan[];
}

function grouped<T, K>(
  values: readonly T[],
  key: (value: T) => K,
): Map<K, T[]> {
  const result = new Map<K, T[]>();
  for (const value of values) {
    const k = key(value);
    if (!result.has(k)) result.set(k, []);
    result.get(k)!.push(value);
  }
  return result;
}

function locate(parts: readonly TextPart[]): Located[] {
  const located: Located[] = [];
  let heading: Heading | undefined;
  let previous: string | undefined;
  const chapters = new Set<string>();
  for (const {chapter, bytes} of [...parts].sort((a, b) =>
    compareLabels(a.chapter, b.chapter),
  )) {
    if (chapters.has(chapter)) throw new Error('Duplicate chapter object');
    chapters.add(chapter);
    for (const {kind, record, address} of textAddresses(bytes)) {
      const label = record.r as string;
      if (chapterOf(label) !== chapter)
        throw new Error('Record in wrong chapter');
      if (kind === 'heading') {
        heading = [chapter, verseOf(label), ...address];
        continue;
      }
      if (previous && compareLabels(previous, label) >= 0)
        throw new Error('Unordered or duplicate native verse');
      previous = label;
      located.push({
        label,
        address,
        heading,
        words: Array.isArray(record.w) ? record.w.length : 0,
      });
    }
  }
  return located;
}

function attachBlocks(located: Located[], units: readonly Unit[]): void {
  let cursor = 0;
  for (const unit of units) {
    const first = unit.r[0][0];
    const last = unit.r.at(-1)![1];
    while (
      cursor < located.length &&
      compareLabels(located[cursor].label, first) < 0
    )
      cursor++;
    const start = cursor;
    while (
      cursor < located.length &&
      compareLabels(located[cursor].label, last) <= 0
    )
      cursor++;
    const members = located.slice(start, cursor);
    const ranges: ChapterAddress[] = [];
    for (const [ch, verses] of grouped(members, v => chapterOf(v.label))) {
      const first = verses[0];
      const last = verses[verses.length - 1];
      const offset =
        first.heading?.[0] === ch && first.heading[1] === verseOf(first.label)
          ? first.heading[2]
          : first.address[0];
      ranges.push([ch, offset, last.address[0] + last.address[1] - offset]);
    }
    const block: Block = [unit.u, ranges];
    for (const verse of members) {
      if (verse.block) throw new Error('Overlapping literary blocks');
      verse.block = block;
    }
  }
}

function context(verses: readonly Located[]) {
  const u = [
    ...new Map(
      verses.filter(v => v.block).map(v => [v.block![0], v.block!]),
    ).values(),
  ];
  const h = [
    ...new Map(
      verses
        .filter(v => v.heading)
        .map(v => [JSON.stringify(v.heading), v.heading!]),
    ).values(),
  ].sort((a, b) => compareLabels(a[0] + '.' + a[1], b[0] + '.' + b[1]));
  return {
    u,
    h,
    block: (v: Located) =>
      v.block ? u.findIndex(block => block[0] === v.block![0]) : null,
  };
}

function checkedSpan(
  line: MapLine,
  span: FragmentSpan | undefined,
  override: boolean,
  tokenization: string | undefined,
  end: number,
  words: number,
): WordSpan {
  if (line.i === undefined || !line.nw) throw new Error('Invalid map fragment');
  if (override && (!span || span.r !== line.r || span.tok !== tokenization))
    throw new Error('Missing or inconsistent fragment override');
  if (!override && span) throw new Error('Unneeded fragment override');
  const range = override ? span!.nw : line.nw;
  if (
    !Number.isInteger(range[0]) ||
    !Number.isInteger(range[1]) ||
    range[0] < end ||
    range[0] >= range[1] ||
    range[1] > words
  )
    throw new Error('Invalid fragment word span');
  return range;
}

function fragmentSpans(
  options: PassageOptions,
  verses: ReadonlyMap<string, Located>,
): Map<string, WordSpan> {
  const result = new Map<string, WordSpan>();
  const supplied = new Map(
    (options.spans ?? []).map(span => [`${span.n}:${span.i}`, span]),
  );
  if (supplied.size !== (options.spans ?? []).length)
    throw new Error('Duplicate fragment override');
  const override = options.tokenization !== options.mapTokenization;
  for (const [label, lines] of grouped(options.map, line => line.n)) {
    const verse = verses.get(label);
    if (!verse) continue;
    let end = 0;
    for (const line of [...lines].sort((a, b) => (a.i ?? 0) - (b.i ?? 0))) {
      if (line.i === undefined && line.nw === undefined) continue;
      const key = `${label}:${line.i}`;
      const range = checkedSpan(
        line,
        supplied.get(key),
        override,
        options.tokenization,
        end,
        verse.words,
      );
      end = range[1];
      result.set(key, range);
      supplied.delete(key);
    }
  }
  if (supplied.size)
    throw new Error('Override does not name a held map fragment');
  return result;
}

/** Build both directions from the same final bytes and shared map. */
export function buildPassageRows(options: PassageOptions): PassageRow[] {
  const {sourceNo, map, list} = options;
  const located = locate(options.parts);
  attachBlocks(located, options.units ?? []);
  const byLabel = new Map(located.map(v => [v.label, v]));
  const spans = fragmentSpans(options, byLabel);
  const readers = new Set(readerLabels(list));
  const mapByNative = grouped(map, line => line.n);
  const mapByReader = grouped(
    map.filter(line => line.r !== null),
    line => line.r!,
  );
  for (const reader of mapByReader.keys())
    if (!readers.has(reader)) throw new Error('Unknown reader label');
  const correspondence = (label: string): readonly MapLine[] =>
    mapByNative.get(label) ??
    (readers.has(label) && !mapByReader.has(label)
      ? [{n: label, r: label}]
      : []);
  const spanFor = (line: MapLine): [] | WordSpan =>
    line.i === undefined ? [] : spans.get(`${line.n}:${line.i}`)!;
  const {both, result} = nativeRows(
    sourceNo,
    located,
    map,
    mapByReader,
    correspondence,
    spanFor,
  );
  return [
    ...result,
    ...readerRows(
      sourceNo,
      located,
      byLabel,
      mapByReader,
      correspondence,
      spanFor,
      both,
    ),
  ];
}

type Correspondences = (label: string) => readonly MapLine[];
type SpanFor = (line: MapLine) => [] | WordSpan;
function nativeRows(
  sourceNo: number,
  located: Located[],
  map: readonly MapLine[],
  mapByReader: Map<string, MapLine[]>,
  correspondence: Correspondences,
  spanFor: SpanFor,
) {
  const result: PassageRow[] = [];
  const both = new Set<string>();
  const changedChapters = new Set(
    [...mapByReader]
      .filter(
        ([reader, lines]) =>
          !(
            lines.length === 1 &&
            lines[0].n === reader &&
            lines[0].i === undefined
          ),
      )
      .map(([reader]) => chapterOf(reader)),
  );
  for (const line of map)
    if (line.n !== line.r || line.i !== undefined)
      changedChapters.add(chapterOf(line.n));
  for (const [ch, verses] of grouped(located, v => chapterOf(v.label))) {
    const identical =
      verses.every(v => {
        const lines = correspondence(v.label);
        return (
          lines.length === 1 &&
          lines[0].r === v.label &&
          lines[0].i === undefined
        );
      }) && !changedChapters.has(ch);
    if (identical) both.add(ch);
    const {u, h, block} = context(verses);
    const v: NativeVerse[] = verses.map(verse => {
      const base: [string, number, number, number | null] = [
        verseOf(verse.label),
        ...verse.address,
        block(verse),
      ];
      if (!identical) {
        const mapped: Correspondence[] = correspondence(verse.label)
          .filter(line => line.r !== null)
          .map(line => [line.r!, ...spanFor(line)]);
        return [...base, mapped];
      }
      return base;
    });
    result.push({
      source_no: sourceNo,
      ch,
      kind: identical ? 'b' : 'n',
      v: packed({u, h, v} satisfies PassageValue<NativeVerse>),
    });
  }
  return {both, result};
}

function readerRows(
  sourceNo: number,
  located: Located[],
  byLabel: Map<string, Located>,
  mapByReader: Map<string, MapLine[]>,
  correspondence: Correspondences,
  spanFor: SpanFor,
  both: Set<string>,
): PassageRow[] {
  const result: PassageRow[] = [];
  const suppliedReaders = new Set(
    located.flatMap(v =>
      correspondence(v.label).flatMap(line =>
        line.r === null ? [] : [line.r],
      ),
    ),
  );
  const readerGroups = grouped(
    [...suppliedReaders]
      .filter(r => !both.has(chapterOf(r)))
      .sort(compareLabels),
    chapterOf,
  );
  for (const [ch, labels] of readerGroups) {
    const expected = (label: string): readonly MapLine[] =>
      mapByReader.get(label) ?? [{n: label, r: label}];
    const held = labels.flatMap(label =>
      expected(label).flatMap(line => {
        const verse = byLabel.get(line.n);
        return verse ? [verse] : [];
      }),
    );
    const {u, h, block} = context(held);
    const v: ReaderVerse[] = labels.map(label => {
      const segments: Segment[] = [];
      const lacking: [string, number | null][] = [];
      for (const line of expected(label)) {
        const verse = byLabel.get(line.n);
        if (!verse) {
          lacking.push([line.n, line.i ?? null]);
          continue;
        }
        segments.push([
          chapterOf(line.n),
          verseOf(line.n),
          ...verse.address,
          block(verse),
          ...spanFor(line),
        ]);
      }
      return lacking.length
        ? [verseOf(label), segments, lacking]
        : [verseOf(label), segments];
    });
    v.sort((a, b) => comparePart(a[0], b[0]));
    result.push({
      source_no: sourceNo,
      ch,
      kind: 'r',
      v: packed({u, h, v} satisfies PassageValue<ReaderVerse>),
    });
  }
  return result;
}
