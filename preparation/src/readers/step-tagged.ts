/**
 * Reader of STEPBible's tagged word-per-line text (TAHOT, TAGNT and their
 * kin): one element per word row, in file order, with its input location.
 * Interlinear summary lines (`# …`, `#_…`), headings and notices are not data.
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
const ROW = /^[1-3]?[A-Z][a-z]{1,2}\.\d/;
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
}

/**
 * Read the word rows of one input. The native verse is the reference in round
 * brackets where it differs, otherwise the NRSV reference (TAHOT Hebrew,
 * TAGNT Nestle-Aland). A malformed word row fails as `spec` with its line.
 */
export function readTagged(name: string, bytes: Uint8Array): WordRow[] {
  const rows: WordRow[] = [];
  const lines = text(bytes)
    .replace(/^\uFEFF/, '')
    .split('\n');
  for (const [i, raw] of lines.entries()) {
    const line = raw.replace(/\r$/, '');
    if (!ROW.test(line)) continue;
    const cells = line.split('\t');
    const match = REF.exec(cells[0]);
    const book = match && STEP_BOOKS[match[1]];
    if (!match || !book || cells.length !== COLUMNS)
      throw new OpError('spec', 'Word row outside the declared layout', [
        {at: `${name}:${i + 1}`, detail: 'reference or column count'},
      ]);
    const eng = `${book}.${Number(match[2])}.${Number(match[3])}`;
    const r = match[4]
      ? `${book}.${Number(match[4])}.${Number(match[5])}`
      : eng;
    rows.push({
      object: r.slice(0, r.lastIndexOf('.')),
      at: `${name}:${i + 1}`,
      r,
      eng,
      ref: cells[0],
      no: Number(match[8]),
      type: match[9],
      cells: cells.slice(1),
    });
  }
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
