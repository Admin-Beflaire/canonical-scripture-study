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
}

/** A line after the first column heading that carries no word: blank, a summary or a heading. */
const notData = (line: string, cells: string[], heading: string) =>
  line.trim() === '' || line.startsWith('#') || cells[0] === heading;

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
): WordRow[] {
  const rows: WordRow[] = [];
  const lines = text(bytes)
    .replace(/^\uFEFF/, '')
    .split('\n')
    .map(raw => raw.replace(/\r$/, ''));
  const start = lines.findIndex(line => line.split('\t')[0] === heading);
  if (start < 0)
    throw new OpError('spec', 'Input has no declared column heading', [
      {at: name, detail: heading},
    ]);
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    const cells = line.split('\t');
    if (notData(line, cells, heading)) continue;
    const match = REF.exec(cells[0]);
    const book = match && STEP_BOOKS[match[1]];
    if (!match || !book || cells.length !== COLUMNS)
      throw new OpError('spec', 'Line outside the declared layout', [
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
