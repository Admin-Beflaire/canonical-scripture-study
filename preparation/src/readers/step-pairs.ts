/** The passage tables of the STEPBible web application: rows of three strings in one JSON file. */
import type {Reference} from '@css/contracts/src/data/index.ts';
import {OpError} from '../errors.ts';
import {text} from '../common/keys.ts';
import {outside, verseRange} from '../common/pairs.ts';
import {NRSVA} from '../common/nrsva.ts';

export interface Row {
  at: string;
  cells: [string, string, string];
}

export function stepRows(inputs: ReadonlyMap<string, Uint8Array>): Row[] {
  return [...inputs].flatMap(([name, bytes]) => {
    const rows = JSON.parse(text(bytes).replace(/^\uFEFF/, '')) as unknown;
    if (!Array.isArray(rows))
      throw new OpError('spec', 'Input is not a list of rows', [
        {at: name, detail: 'layout'},
      ]);
    return rows.map((cells: unknown, i) => {
      const at = `${name}[${i}]`;
      if (
        !Array.isArray(cells) ||
        cells.length !== 3 ||
        !cells.every(cell => typeof cell === 'string')
      )
        throw new OpError('spec', 'Row outside the declared layout', [
          {at, detail: 'cells'},
        ]);
      return {at, cells: cells as Row['cells']};
    });
  });
}

const ITEM = /^(?:([1-3]?[A-Z][A-Za-z]+)\.)?(\d+)(?::([\d:,\- ]+?))?(?: ff)?$/;
const PIECE = /^(\d+)(?:-(?:(\d+):)?(\d+))?$/;

/** The verses of one item without `;`, one reference per unbroken range. */
function ranges(book: string, item: RegExpExecArray, at: string) {
  const [supplied, , chapter, verses] = item;
  if (verses === undefined) {
    const list = NRSVA[book]?.find(([c]) => c === chapter)?.[1];
    if (!list) throw outside(at, supplied);
    const label = (verse: string) => `${book}.${chapter}.${verse}`;
    return [verseRange(label(list[0]), label(list[list.length - 1]), at)];
  }
  return verses.split(',').map(piece => {
    const match = PIECE.exec(piece.trim());
    if (!match) throw outside(at, supplied);
    const [, from, endChapter = chapter, to = from] = match;
    return verseRange(
      `${book}.${chapter}.${from}`,
      `${book}.${endChapter}.${to}`,
      at,
    );
  });
}

/**
 * The passages of a cell such as `2Kgs.1:1; 3:4-5` or `Gen.37:4, 11, 28`. An
 * item without a book has that of the item before it. `misprints` gives the
 * reading of an item that has no other sense.
 */
export function stepPassages(
  cell: string,
  at: string,
  misprints: Readonly<Record<string, string>> = {},
): Reference[] {
  let book = '';
  return cell.split(';').flatMap(part => {
    const s = part.trim();
    const item = ITEM.exec(misprints[s] ?? s);
    if (!item) throw outside(at, s);
    book = item[1] ?? book;
    return ranges(book, item, at).map(n => ({s, n}));
  });
}
