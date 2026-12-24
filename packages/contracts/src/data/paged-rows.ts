import {AddressError, readRecords, textAddresses} from './addressing.ts';
import {compareLabels, comparePart} from './labels.ts';
import {parseIdentifier} from './identifiers.ts';
import {articleKey, relationKey} from './keys.ts';
import {
  chapterOf,
  verseOf,
  createIntervalResolver,
} from './reference-intervals.ts';
import type {Reference, SchemeMaps} from './reference-intervals.ts';
import type {VerseList} from './scheme-map.ts';
import {
  ENTRY_PAGE,
  REFERENCE_PAGE,
  SEARCH_PAGE,
  correctedKeys,
  correctedWord,
  indexKey,
  lemma,
  lemmaForms,
  lemmaQuery,
  norm,
  packed,
  pages,
} from './index-rows.ts';
import type {
  ArticleAddress,
  ChapterPositions,
  EntryRow,
  PageRange,
  PassageRefRow,
  PassageReference,
  Position,
  SearchRow,
} from './index-rows.ts';

export interface EvidencePart {
  part: string;
  bytes: Uint8Array;
}
export interface TextPart {
  chapter: string;
  bytes: Uint8Array;
}
interface Reading {
  t?: string;
  lem?: string;
  l?: string[];
}
interface Word extends Reading {
  v?: Reading[];
}

function add<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  if (!map.has(key)) map.set(key, []);
  map.get(key)!.push(value);
}

/** The entry-index key of an identifier, lemma or subject key (D1 §2.6); Study normalizes host keys with it. */
export function entryKey(key: string): string {
  const colon = key.indexOf(':');
  if (key.startsWith('subj:'))
    return indexKey(
      'subj:' +
        key
          .slice(colon + 1)
          .trim()
          .toLowerCase(),
    );
  if (key.startsWith('lemma:'))
    return indexKey('lemma:' + lemmaQuery(key.slice(colon + 1)));
  parseIdentifier(key);
  return indexKey(key);
}

/** `lemma:a, b` is the two keys `lemma:a` and `lemma:b`. */
function splitLemmaKey(key: string): string[] {
  return key.startsWith('lemma:')
    ? lemmaForms(key.slice(6)).map(form => `lemma:${form}`)
    : [key];
}

/** Build both aid indexes from the final article/relation bytes; part order is source order. */
export function buildAidRows(
  source: {
    no: number;
    id: string;
    kind: 'aid' | 'support' | 'relation';
    refscheme: string;
  },
  parts: readonly EvidencePart[],
  maps: SchemeMaps,
  list: VerseList,
): {entry: EntryRow[]; passage_ref: PassageRefRow[]} {
  const resolve = createIntervalResolver(maps, list);
  const entries = new Map<string, ArticleAddress[]>();
  const references = new Map<string, PassageReference[]>();
  const seen = new Set<string>();
  if (new Set(parts.map(p => p.part)).size !== parts.length)
    throw new Error('Duplicate evidence part');
  for (const {part, bytes} of parts) {
    (source.kind === 'relation' ? relationKey : articleKey)(source.id, part);
    for (const line of readRecords(bytes)) {
      const record = line.record;
      const id = record.id;
      if (typeof id !== 'string' || seen.has(id))
        throw new AddressError('Missing or duplicate article/relation id');
      seen.add(id);
      const addr: ArticleAddress = [part, line.offset, line.length];
      if (source.kind !== 'relation') {
        const keys = new Set(
          correctedKeys(record).flatMap(splitLemmaKey).map(entryKey),
        );
        for (const key of keys) add(entries, key, addr);
      }
      const refs =
        source.kind === 'relation'
          ? ([record.a, record.b] as Reference[])
          : ((record.p ?? []) as Reference[]);
      for (const ref of refs) {
        for (const [ch, from, to] of resolve(ref.n, source.refscheme))
          add(references, ch, [from, to, ...addr]);
      }
    }
  }
  const entry = [...entries]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .flatMap(([k, addresses]) => {
      const chunks = pages(addresses, ENTRY_PAGE);
      return chunks.map((v, pg) => ({
        source_no: source.no,
        k,
        pg,
        np: chunks.length,
        v: packed(v),
      }));
    });
  const passage_ref = referencePages(source.no, references);
  return {entry, passage_ref};
}

function referencePages(
  sourceNo: number,
  references: ReadonlyMap<string, PassageReference[]>,
): PassageRefRow[] {
  return [...references].flatMap(([ch, refs]) => {
    const unique = [
      ...new Map(refs.map(ref => [JSON.stringify(ref), ref])).values(),
    ];
    unique.sort(
      (a, b) =>
        comparePart(a[0], b[0]) ||
        (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0) ||
        a[3] - b[3] ||
        comparePart(a[1], b[1]),
    );
    const chunks = pages(unique, REFERENCE_PAGE);
    const dir: PageRange[] = chunks.map(chunk => [
      chunk[0][0],
      chunk.reduce(
        (high, ref) => (comparePart(high, ref[1]) < 0 ? ref[1] : high),
        chunk[0][1],
      ),
    ]);
    return chunks.map((v, pg) => ({
      source_no: sourceNo,
      ch,
      pg,
      np: chunks.length,
      dir: pg === 0 && chunks.length > 1 ? packed(dir) : null,
      v: packed(v),
    }));
  });
}

export function overlappingPages(
  dir: readonly PageRange[],
  from: string,
  to: string,
): number[] {
  return dir.flatMap(([low, high], pg) =>
    pg > 0 && comparePart(low, to) <= 0 && comparePart(high, from) >= 0
      ? [pg]
      : [],
  );
}

function readingKeys(reading: Reading): string[] {
  const keys = new Set<string>();
  if (reading.t && norm(reading.t)) keys.add('f:' + norm(reading.t));
  for (const id of reading.l ?? []) {
    parseIdentifier(id);
    keys.add('l:' + id);
  }
  for (const form of lemmaForms(reading.lem ?? ''))
    keys.add('l:lemma:' + lemma(form));
  return [...keys].map(indexKey);
}

function positions(
  items: readonly {ch: string; position: Position}[],
): ChapterPositions[] {
  const chapters = new Map<string, Position[]>();
  for (const {ch, position} of items) add(chapters, ch, position);
  return [...chapters];
}

/** One position per word or variant per key, not per analysis or witness. */
export function buildSearchRows(
  sourceNo: number,
  parts: readonly TextPart[],
): SearchRow[] {
  if (new Set(parts.map(p => p.chapter)).size !== parts.length)
    throw new Error('Duplicate chapter object');
  const keyed = new Map<string, {ch: string; position: Position}[]>();
  for (const {chapter, bytes} of [...parts].sort((a, b) =>
    compareLabels(a.chapter, b.chapter),
  )) {
    for (const {record, kind} of textAddresses(bytes)) {
      if (kind !== 'verse') continue;
      const label = record.r as string;
      if (chapterOf(label) !== chapter)
        throw new Error('Verse in wrong chapter');
      const verse = verseOf(label);
      for (const [index, word] of ((record.w ?? []) as Word[]).entries()) {
        const searched = correctedWord(record, index, word);
        for (const [i, reading] of [searched, ...(word.v ?? [])].entries()) {
          const position: Position = i ? [verse, index, i - 1] : [verse, index];
          for (const key of readingKeys(reading))
            add(keyed, key, {ch: chapter, position});
        }
      }
    }
  }
  return [...keyed].flatMap(([k, items]) => {
    const chunks = pages(items, SEARCH_PAGE);
    return chunks.map((chunk, pg) => ({
      source_no: sourceNo,
      k,
      pg,
      np: chunks.length,
      p: packed(positions(chunk)),
    }));
  });
}
