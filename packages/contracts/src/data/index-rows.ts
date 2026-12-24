import type {SourceKind, SourceManifest} from './manifest.ts';

export const KEY_BYTES = 96;
export const ROW_BYTES = 64 * 1024;
export const ENTRY_PAGE = 50;
export const REFERENCE_PAGE = 200;
export const SEARCH_PAGE = 1000;

export type SqlValue = string | number | null;
export type StoreKind = 'text' | 'saids';
export const storeKind = (kind: SourceKind): StoreKind =>
  kind === 'text' ? 'text' : 'saids';

export interface CatalogueRow {
  source_no: number;
  id: string;
  kind: SourceKind;
  scheme: string;
  division: string | null;
  cite: string;
  ident: string;
  rights: string;
  since: string;
}

export function catalogueRow(
  manifest: SourceManifest,
  since: string,
): CatalogueRow {
  const ident: Record<string, unknown> = {...manifest.identity};
  delete ident.scheme;
  const {license, url, attribution, notices} = manifest.rights;
  return {
    source_no: manifest.no,
    id: manifest.id,
    kind: manifest.kind,
    scheme:
      manifest.kind === 'text' ? manifest.identity.scheme : manifest.refscheme,
    division: manifest.division ?? null,
    cite: JSON.stringify(manifest.cite),
    ident: JSON.stringify(ident),
    rights: JSON.stringify({license, url, attribution, notices}),
    since,
  };
}

export type ChapterAddress = [chapter: string, offset: number, length: number];
export type Block = [unit: string, ranges: ChapterAddress[]];
export type Heading = [
  chapter: string,
  verse: string,
  offset: number,
  length: number,
];
export type WordSpan = [from: number, to: number];
export type Correspondence = [reader: string, ...span: [] | WordSpan];
export type NativeVerse = [
  verse: string,
  offset: number,
  length: number,
  block: number | null,
  ...correspondences: [] | [Correspondence[]],
];
export type Segment = [
  chapter: string,
  verse: string,
  offset: number,
  length: number,
  block: number | null,
  ...span: [] | WordSpan,
];
export type ReaderVerse = [
  verse: string,
  segments: Segment[],
  lacking?: [native: string, fragment: number | null][],
];
export interface PassageValue<T extends NativeVerse | ReaderVerse> {
  u: Block[];
  h: Heading[];
  v: T[];
}
export interface PassageRow {
  source_no: number;
  ch: string;
  kind: 'b' | 'n' | 'r';
  v: string;
}
export interface LiteraryUnitRow {
  unit: string;
  name: string;
  r: string;
  sub: string | null;
  links: string | null;
  by: string;
}
export type ArticleAddress = [part: string, offset: number, length: number];
export type PassageReference = [
  from: string,
  to: string,
  ...address: ArticleAddress,
];
export type PageRange = [from: string, to: string];
export interface EntryRow {
  source_no: number;
  k: string;
  pg: number;
  np: number;
  v: string;
}
export interface PassageRefRow {
  source_no: number;
  ch: string;
  pg: number;
  np: number;
  dir: string | null;
  v: string;
}
export type Position = [verse: string, index: number, variant?: number];
export type ChapterPositions = [chapter: string, positions: Position[]];
export interface SearchRow {
  source_no: number;
  k: string;
  pg: number;
  np: number;
  p: string;
}
export type IndexRow = PassageRow | EntryRow | PassageRefRow | SearchRow;

export interface IndexRows {
  passage: PassageRow[];
  search: SearchRow[];
  entry: EntryRow[];
  passage_ref: PassageRefRow[];
}

export function packed(value: unknown): string {
  const json = JSON.stringify(value);
  if (new TextEncoder().encode(json).length > ROW_BYTES)
    throw new Error('Packed row exceeds the byte bound');
  return json;
}

export function indexKey(key: string): string {
  if (!key || new TextEncoder().encode(key).length > KEY_BYTES)
    throw new Error('Index key exceeds the byte bound or is empty');
  return key;
}

export function norm(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0591-\u05af\u05bd\u05be\u05c0\u05c3\u05c6]/gu, '')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/ς/gu, 'σ')
    .replace(/[\p{P}\\/]/gu, '')
    .normalize('NFC');
}

export function lemma(value: string): string {
  return norm(value)
    .normalize('NFD')
    .replace(/[\u05b0-\u05bc\u05bf\u05c1\u05c2\u05c7]/gu, '')
    .normalize('NFC');
}

/** A supplied lemma or headword may list several forms; each is a lemma of its own. */
export function lemmaForms(value: string): string[] {
  return value
    .split(',')
    .map(form => form.trim())
    .filter(form => lemma(form));
}

interface CorrectionNote {
  t?: unknown;
  at?: unknown;
  f?: unknown;
  x?: unknown;
}

const proposals = (record: {n?: unknown}) =>
  ((record.n ?? []) as CorrectionNote[]).filter(
    note => note.t === 'cor' && note.x !== undefined && note.x !== null,
  );

/** The word's lemma and identifiers as searched: a correction's proposed value stands for the supplied one. */
export function correctedWord<T extends object>(
  record: {n?: unknown},
  index: number,
  word: T,
): T {
  let result = word;
  for (const note of proposals(record))
    if (note.at === index && (note.f === 'lem' || note.f === 'l'))
      result = {...result, [note.f]: note.x};
  return result;
}

/** An article's keys as looked up: a corrected `id` stands for the supplied one. */
export function correctedKeys(record: {
  id?: unknown;
  k?: unknown;
  n?: unknown;
}): string[] {
  const id = String(record.id);
  const note = proposals(record).find(n => n.f === 'id');
  const keys = [id, ...((record.k ?? []) as string[])];
  return note ? keys.map(key => (key === id ? String(note.x) : key)) : keys;
}

/** The lemma key of a lookup; a whole listed value is looked up by its first form. */
export function lemmaQuery(value: string): string {
  return lemma(lemmaForms(value)[0] ?? '');
}

export function pages<T>(items: readonly T[], size: number): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new Error('Invalid page size');
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size)
    result.push(items.slice(i, i + size));
  return result;
}
