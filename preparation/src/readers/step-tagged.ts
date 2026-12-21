/**
 * Reader of STEPBible's tagged word-per-line text (TAHOT, TAGNT and their
 * kin): one element per word row, in file order, with its input location.
 * The file's title, notices and field descriptions precede its first column
 * heading. After it, only word rows, interlinear summary lines (`# …`, `#_…`),
 * blank lines and repeated column headings occur; any other line fails.
 */
import {compareLabels} from '@css/contracts/src/data/index.ts';
import type {Element} from '../context.ts';
import {OpError} from '../errors.ts';
import {text} from '../common/keys.ts';

/** STEP book codes of the Old and New Testaments → OSIS (Source Records §2.2). */
export const STEP_BOOKS: Record<string, string> = Object.fromEntries(
  (
    'Gen Gen Exo Exod Lev Lev Num Num Deu Deut Jos Josh Jdg Judg Rut Ruth 1Sa 1Sam 2Sa 2Sam 1Ki 1Kgs 2Ki 2Kgs ' +
    '1Ch 1Chr 2Ch 2Chr Ezr Ezra Neh Neh Est Esth Job Job Psa Ps Pro Prov Ecc Eccl Sng Song Isa Isa Jer Jer ' +
    'Lam Lam Ezk Ezek Dan Dan Hos Hos Jol Joel Amo Amos Oba Obad Jon Jonah Mic Mic Nam Nah Hab Hab Zep Zeph ' +
    'Hag Hag Zec Zech Mal Mal Mat Matt Mrk Mark Luk Luke Jhn John Act Acts Rom Rom 1Co 1Cor 2Co 2Cor Gal Gal ' +
    'Eph Eph Php Phil Col Col 1Th 1Thess 2Th 2Thess 1Ti 1Tim 2Ti 2Tim Tit Titus Phm Phlm Heb Heb Jas Jas ' +
    '1Pe 1Pet 2Pe 2Pet 1Jn 1John 2Jn 2John 3Jn 3John Jud Jude Rev Rev'
  )
    .split(' ')
    .flatMap((code, i, all) => (i % 2 ? [] : [[code, all[i + 1]]])),
);

export const COLUMNS = 17;
const REF =
  /^([1-3]?[A-Z][a-z]{1,2})\.(\d{1,3})\.(\d{1,3})(?:\((\d{1,3})\.(\d{1,3})\))?(?:\[(\d{1,3}\.\d{1,3})\])?(?:\{(\d{1,3}\.\d{1,3})\})?#(\d{1,4})=([A-Za-z()+]{1,24})$/;

/** A word row: native verse, NRSV verse, word number, text type and the cells after the reference. */
export interface WordRow extends Element {
  r: string;
  eng: string;
  ref: string;
  no: number;
  type: string;
  cells: string[];
  notes?: string[];
}

const SUMMARY_REF =
  /^#[ _]([1-3]?[A-Z][a-z]{1,2})\.(\d{1,3})\.(\d{1,3})(?:(?:\((\d+\.\d+)\)|\[\d+\.\d+\]|\{\d+\.\d+\})|(?: \(Heb: (\d+\.\d+)[ab]?(?:-(?:\d+\.)?\d+[ab]?)?\))|(?: \[KJV \d+\.\d+[ab]?(?:-\d+[ab]?)?\]))? *$/;

export const TAHOT_HEADER = [
  'Eng (Heb) Ref & Type',
  'Hebrew',
  'Transliteration',
  'Translation',
  'dStrongs',
  'Grammar',
  'Meaning Variants',
  'Spelling Variants',
  'Root dStrong+Instance',
  'Alternative Strongs+Instance',
  'Conjoin word',
  'Expanded Strong tags',
  '',
  '',
  '',
  '',
  '',
].join('\t');
export const TAGNT_HEADER = [
  'Word & Type',
  'Greek',
  'English translation',
  'dStrongs = Grammar',
  'Dictionary form =  Gloss',
  'editions',
  'Meaning variants',
  'Spelling variants',
  'Spanish translation',
  'Sub-meaning',
  'Conjoin word',
  'sStrong+Instance',
  'Alt Strongs',
  '',
  '',
  '',
  '',
].join('\t');

/** Recognize only the interlinear views documented for this input layout. */
function summary(
  cells: readonly string[],
  grammar: string,
  width: number,
): boolean {
  const [label, ...values] = cells;
  const ref = SUMMARY_REF.exec(label);
  // Two identified renderings vary in empty padding without varying the word layout.
  const padded =
    cells.length === COLUMNS ||
    (grammar === '#_Word=Grammar' &&
      cells.length === 18 &&
      label !== '#_Significant variant') ||
    (label === '#_Word+Grammar' && cells.length === 16);
  return (
    padded &&
    ((ref && !!STEP_BOOKS[ref[1]]) ||
      label === '#_Translation' ||
      label === grammar ||
      label === '#_Significant variant') &&
    values
      .slice(label === '#_Significant variant' ? 10 : width)
      .every(value => !value.trim())
  );
}

function columnHeader(name: string, lines: readonly string[], heading: string) {
  const greek = heading === TAGNT_HEADER;
  const alternate = greek
    ? heading
        .split('\t')
        .map((field, i) => (i === 13 ? '^ (extra) & v (variant) Notes' : field))
        .join('\t')
    : undefined;
  const header = (line: string) => line === heading || line === alternate;
  const firstColumn = heading.split('\t')[0];
  const start = lines.findIndex(line => line.split('\t')[0] === firstColumn);
  if (
    start < 0 ||
    !header(lines[start]) ||
    lines.slice(0, start).some(line => REF.test(line.split('\t')[0]))
  )
    throw new OpError('spec', 'Input has no declared column heading', [
      {at: name, detail: firstColumn},
    ]);
  return {greek, header, start, firstColumn};
}

function wordRow(cells: string[], at: string): WordRow {
  const match = REF.exec(cells[0]);
  const book = match && STEP_BOOKS[match[1]];
  if (!match || !book || cells.length !== COLUMNS)
    throw new OpError('spec', 'Line outside the declared layout', [
      {at, detail: 'reference or column count'},
    ]);
  const eng = `${book}.${Number(match[2])}.${Number(match[3])}`;
  const r = match[4] ? `${book}.${Number(match[4])}.${Number(match[5])}` : eng;
  return {
    object: r.slice(0, r.lastIndexOf('.')),
    at,
    r,
    eng,
    ref: cells[0],
    no: Number(match[8]),
    type: match[9],
    cells: cells.slice(1),
  };
}

interface SummaryNote {
  anchor?: RegExpExecArray;
  at: string;
  values: string[];
}

/** Resolve each supplied anchor against the word rows of this input. */
function attachNotes(rows: readonly WordRow[], notes: readonly SummaryNote[]) {
  const targets = new Map<string, Map<string, WordRow>>();
  const firstWord = new Map<string, WordRow>();
  for (const row of rows) {
    const first = firstWord.get(row.r) ?? row;
    firstWord.set(row.r, first);
    let native = targets.get(row.eng);
    if (!native) targets.set(row.eng, (native = new Map()));
    native.set(row.r, first);
  }
  for (const note of notes) {
    const [, code, chapter, verse, greekNative, hebrewNative] =
      note.anchor ?? [];
    const book = STEP_BOOKS[code];
    const native = targets.get(`${book}.${Number(chapter)}.${Number(verse)}`);
    const explicit = greekNative ?? hebrewNative;
    const target = explicit
      ? native?.get(`${book}.${explicit.split('.').map(Number).join('.')}`)
      : native?.size === 1
        ? native.values().next().value
        : undefined;
    if (!target)
      throw new OpError(
        'spec',
        'Significant variant has no unique native verse',
        [{at: note.at, detail: note.anchor?.[0] ?? 'missing verse anchor'}],
      );
    (target.notes ??= []).push(...note.values);
  }
}

/**
 * Read the word rows of one input, whose column heading starts with `heading`.
 * The native verse is the reference in round brackets where it differs,
 * otherwise the NRSV reference (TAHOT Hebrew, TAGNT Nestle-Aland). A line that
 * is neither a word row of the declared layout nor a permitted non-data line
 * fails as `spec` with its location, so no word row is skipped silently.
 */
export function readTagged(
  name: string,
  bytes: Uint8Array,
  heading: string,
  visitPreamble?: (lines: readonly string[]) => void,
): WordRow[] {
  const rows: WordRow[] = [];
  const lines = text(bytes)
    .replace(/^\uFEFF/, '')
    .split('\n')
    .map(raw => raw.replace(/\r$/, ''));
  const {greek, header, start, firstColumn} = columnHeader(
    name,
    lines,
    heading,
  );
  visitPreamble?.(lines.slice(0, start));
  const {grammar, width} = greek
    ? {grammar: '#_Word=Grammar', width: 11}
    : {grammar: '#_Word+Grammar', width: 10};
  const refs = new Set<string>();
  const notes: SummaryNote[] = [];
  let anchor: RegExpExecArray | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const cells = line.split('\t');
    const at = `${name}:${i + 1}`;
    const significant = cells[0] === '#_Significant variant';
    if (summary(cells, grammar, width)) {
      anchor = SUMMARY_REF.exec(cells[0]) ?? anchor;
      if (significant) {
        const values = cells.slice(1).filter(value => value.trim());
        if (values.length) notes.push({anchor, at, values});
      }
      continue;
    }
    if (significant)
      throw new OpError(
        'spec',
        'Significant variant outside the declared layout',
        [{at, detail: cells[0]}],
      );
    if (i <= start || !line.trim() || header(line)) continue;
    const row = wordRow(cells, at);
    if (refs.has(row.ref))
      throw new OpError('spec', 'Duplicate supplied word row', [
        {at, detail: 'reference occurs twice'},
      ]);
    refs.add(row.ref);
    rows.push(row);
  }
  if (!rows.length)
    throw new OpError('spec', 'Tagged input has no word rows', [
      {at: name, detail: firstColumn},
    ]);
  if (notes.length) attachNotes(rows, notes);
  return rows;
}

/**
 * Native verses in native order, each with its word rows in file order: a
 * native verse split across NRSV verses keeps its order, and inserted words
 * such as `#0501` stay where the file places them.
 */
export function verses(rows: readonly WordRow[]): Map<string, WordRow[]> {
  const byVerse = new Map<string, WordRow[]>();
  for (const row of rows) {
    if (!byVerse.has(row.r)) byVerse.set(row.r, []);
    byVerse.get(row.r)!.push(row);
  }
  return new Map([...byVerse].sort(([a], [b]) => compareLabels(a, b)));
}

/** Cells past `used` must be empty; anything else is outside the specification. */
export function requireEmpty(row: WordRow, used: number): void {
  if (row.cells.slice(used).some(cell => cell.trim() !== ''))
    throw new OpError('spec', 'Word row has a value in an undeclared column', [
      {at: row.at, detail: row.r},
    ]);
}
