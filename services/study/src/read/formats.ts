import {headerOf, readText, type Locator} from './ranges.ts';
import type {ReadSession} from './session.ts';
import {ReadError} from './states.ts';

/** The serving formats Data Preparation writes, read from their verified bytes and headers.
 *  Study composes wording with the same rules; it imports no preparation code. */
export const TAGGED = 'stepbible-direct-shards/1';
export const AMALGAM = 'amalgam-direct/1';
/** Plain body text without word rows (a translation, commentary or background). */
export const PLAIN = 'plain-text/1';
export const WORD_FORMATS: readonly string[] = [TAGGED, AMALGAM];
export const TEXT_FORMATS: readonly string[] = [...WORD_FORMATS, PLAIN];

export interface Word {
  /** Index of the source row within its native verse, as search positions count it. */
  row: number;
  form: string;
  /** Scalar range in the verse wording; null for a row outside the base wording. */
  at: [number, number] | null;
  details: Record<string, unknown>;
}
export interface Verse {
  unit: string;
  text: string;
  words: Word[];
}
export type Header = Record<string, unknown>;

const HEADERS = new Map<string, Header>();
const MAX_HEADERS = 64;

/** A shard header, verified against its registered digest and kept by that digest. */
export async function header(
  session: ReadSession,
  of: Locator,
): Promise<Header> {
  const range = headerOf(of);
  if (!range) return {};
  const known = HEADERS.get(range.sha256);
  if (known) return known;
  const text = await readText(session, range);
  const value = parseJson(text.startsWith('# ') ? text.slice(2) : text);
  if (HEADERS.size >= MAX_HEADERS) HEADERS.delete(HEADERS.keys().next().value!);
  HEADERS.set(range.sha256, value as Header);
  return value as Header;
}

export const incompatible = (format: string) =>
  new ReadError(
    'incompatible_index',
    `This Study does not read the format ${format}; it needs a rebuild`,
  );

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ReadError('corrupt', 'A stored record is not readable');
  }
}

const lines = (text: string) => text.split('\n').filter(line => line);

/** One space between words, none after a Hebrew maqaf; an empty form takes no space. */
function compose(
  words: {form: string; base: boolean}[],
  hebrew: boolean,
): {text: string; at: ([number, number] | null)[]} {
  let text = '';
  let length = 0;
  const at = words.map(({form, base}): [number, number] | null => {
    if (!base) return null;
    if (form && text && !(hebrew && text.endsWith('־'))) {
      text += ' ';
      length += 1;
    }
    const start = length;
    text += form;
    length += [...form].length;
    return [start, length];
  });
  return {text, at};
}

const REFERENCE =
  /^(?<book>[A-Za-z0-9]+)\.(?<c>\d+)\.(?<v>\d+)(?:\((?<round>\d+\.\d+)\))?/;

function nativeUnit(reference: string): string {
  const match = reference.match(REFERENCE)?.groups;
  if (!match) throw new ReadError('corrupt', 'Unreadable word row reference');
  const [chapter, verse] = match.round
    ? match.round.split('.')
    : [match.c, match.v];
  return `${match.book}.${Number(chapter)}.${Number(verse)}`;
}

const editions = (cell: string) =>
  cell.split('+').map(name => name.split(/[«»]/)[0].trim());

function taggedWord(cells: string[], hebrew: boolean, baseEdition: unknown) {
  if (hebrew)
    return {
      form: cells[1].replaceAll('//', ' ').replace(/[/\\]/g, '').trim(),
      base: true,
    };
  const match = cells[1].match(/^(.*?) \([^()]*\)$/);
  if (!match) throw new ReadError('corrupt', 'Unreadable Greek word row');
  return {
    form: match[1].trim(),
    base: editions(cells[4]).includes(String(baseEdition)),
  };
}

/** Word rows of a tagged shard, grouped by native verse in stored order. */
function taggedVerses(body: string, head: Header): Verse[] {
  const columns = head.columns as string[] | undefined;
  if (head.format !== TAGGED || !Array.isArray(columns))
    throw new ReadError('corrupt', 'Unknown tagged shard layout');
  const hebrew = columns[1] === 'Hebrew';
  const verses = new Map<string, string[][]>();
  for (const line of lines(body)) {
    const cells = line.split('\t');
    if (cells.length !== columns.length)
      throw new ReadError('corrupt', 'Word row has the wrong column count');
    const unit = nativeUnit(cells[0]);
    verses.set(unit, [...(verses.get(unit) ?? []), cells]);
  }
  return [...verses].map(([unit, rows]) => {
    const words = rows.map(cells =>
      taggedWord(cells, hebrew, head.base_edition),
    );
    const {text, at} = compose(words, hebrew);
    return {
      unit,
      text,
      words: rows.map((cells, row) => ({
        row,
        form: words[row].form,
        at: at[row],
        details: Object.fromEntries(
          columns
            .map((name, i) => [name, cells[i]])
            .filter((entry, i) => i !== 1 && entry[1]),
        ),
      })),
    };
  });
}

export interface Reading {
  stream_key: string;
  form: string;
  native_ref: string;
  native_order: number;
  [key: string]: unknown;
}
export interface AmalgamRow {
  unit: string;
  word_id: string;
  anchor_id: string;
  readings: Reading[];
  absences: Record<string, unknown>[];
  tags: Record<string, unknown>;
}

/** What a stream is: the base text, a manuscript, or an edition outside manuscript counts. */
export function streamClass(stream: string, head: Header) {
  if (stream === head.base_stream) return 'base';
  const inputs = (head.metadata as {inputs?: Record<string, {kind?: string}>})
    ?.inputs;
  return inputs?.[stream]?.kind === 'manuscript' ? 'manuscript' : 'edition';
}

/** One reading with its class; operative kaige agreement is no independent support. */
export function classified(reading: Record<string, unknown>, head: Header) {
  const kaige = reading.kaige as {status?: string}[] | undefined;
  return {
    ...reading,
    evidence_class: streamClass(String(reading.stream_key), head),
    ...(kaige?.some(label => label.status === 'operative')
      ? {independent_support_with_mt: false}
      : {}),
  };
}

function amalgamVerses(body: string, head: Header): Verse[] {
  const verses = new Map<string, AmalgamRow[]>();
  for (const line of lines(body)) {
    const row = parseJson(line) as AmalgamRow;
    verses.set(row.unit, [...(verses.get(row.unit) ?? []), row]);
  }
  return [...verses].map(([unit, rows]) => {
    const base = rows
      .flatMap((row, index) =>
        row.readings
          .filter(
            r => r.stream_key === head.base_stream && r.native_ref === unit,
          )
          .map(r => ({index, order: r.native_order, form: r.form, base: true})),
      )
      .sort((a, b) => a.order - b.order);
    const {text, at} = compose(base, false);
    const spans = new Map(base.map((word, i) => [word.index, at[i]]));
    return {
      unit,
      text,
      words: rows.map((row, index) => ({
        row: index,
        form:
          row.readings.find(r => r.stream_key === head.base_stream)?.form ?? '',
        at: spans.get(index) ?? null,
        details: {
          word_id: row.word_id,
          anchor_id: row.anchor_id,
          readings: row.readings.map(r => classified(r, head)),
          ...(row.absences.length ? {absences: row.absences} : {}),
          ...row.tags,
        },
      })),
    };
  });
}

/** The verses of one verified whole-line range. Plain body text is returned as it is
 *  stored; an unknown format is never read as if it were plain. */
export function verses(
  format: unknown,
  body: string,
  head: Header,
  unit: string,
): Verse[] {
  if (format === TAGGED) return taggedVerses(body, head);
  if (format === AMALGAM) return amalgamVerses(body, head);
  if (format !== PLAIN) throw incompatible(String(format));
  return [{unit, text: body.replace(/\n$/, ''), words: []}];
}

/** Which edition and witness each amalgam stream is, resolved from the shard header. */
export function streams(head: Header, keys: Iterable<string>) {
  const inputs = (head.metadata as {inputs?: Record<string, object>})?.inputs;
  return Object.fromEntries(
    [...new Set(keys)].map(key => [
      key,
      {...inputs?.[key], evidence_class: streamClass(key, head)},
    ]),
  );
}

/** The recorded notes of one verse as separate attributed entries. */
export function noteEntries(
  format: unknown,
  body: string,
  head: Header,
): Record<string, unknown>[] {
  const value = parseJson(body);
  if (format !== 'amalgam-notes/1') return value as Record<string, unknown>[];
  const {textual_variants, witness_coverage} = value as {
    textual_variants: {readings: Record<string, unknown>[]}[];
    witness_coverage: Record<string, unknown>[];
  };
  return [
    ...textual_variants.map(variant => ({
      kind: 'textual_variant',
      ...variant,
      readings: variant.readings.map(r => classified(r, head)),
    })),
    ...witness_coverage.map(coverage => ({
      kind: 'witness_coverage',
      ...coverage,
      evidence_class: streamClass(String(coverage.stream_key), head),
    })),
  ];
}
