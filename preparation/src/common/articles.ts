/**
 * Articles of sources supplied as marked-up text: references against the verse
 * list, whitespace and the direct comparison of stored articles with their elements.
 */
import {
  compareFields,
  compareObjects,
  groupObjects,
} from '../checks/compare.ts';
import {fieldsWithPreserved} from '../checks/compare.ts';
import type {PreservedFields} from '../checks/compare.ts';
import type {Element, Mapped, Rec} from '../context.ts';
import {compact} from './text.ts';
import {NRSVA} from './nrsva.ts';

/**
 * One supplied article; `blocks` is its body and `supplied` all wording of its
 * source item, read by a plain walk that selects nothing.
 */
export interface ArticleElement extends Element {
  id: string;
  k?: string[];
  p?: Rec[];
  h?: string;
  d?: string;
  blocks: string[];
  supplied: string;
  refs?: Rec[];
  by: string;
}

export const collapse = (value: string) =>
  value.replace(/[ \t\r\n]+/g, ' ').trim();

/** A verse of the NRSVA list as a label. */
export function verseLabel(
  book: string,
  chapter: string,
  verse: string,
): string | undefined {
  return NRSVA[book]?.find(([c]) => c === chapter)?.[1].includes(verse)
    ? `${book}.${chapter}.${verse}`
    : undefined;
}

/**
 * A reference of the form `Book.c.v`, `Book.c.v-v`, `Book.c.v-c.v` or a comma list
 * of verses and ranges. A part outside the verse list keeps only its text.
 */
export function bookReferences(
  supplied: string,
  books: ReadonlyMap<string, string>,
): Rec[] {
  const m = /^([1-4]?[A-Za-z]+)\.(\d+)\.(.+)$/.exec(supplied);
  const book = books.get(m?.[1] ?? '') ?? m?.[1];
  if (!m || !book) return [{s: supplied}];
  let chapter = m[2];
  return m[3].split(',').map((part): Rec => {
    const range = /^(\d+)(?:-(?:(\d+)\.)?(\d+))?$/.exec(part.trim());
    if (!range) return {s: supplied};
    const from = verseLabel(book, chapter, range[1]);
    chapter = range[2] ?? chapter;
    const to = range[3] ? verseLabel(book, chapter, range[3]) : undefined;
    if (!from || (range[3] && !to)) return {s: supplied};
    return {s: supplied, n: to ? [from, to] : from};
  });
}

/** A part that would exceed 1 MiB continues in a numbered one; ids stay in order. */
export function bounded(rows: ArticleElement[]): ArticleElement[] {
  const parts = new Map<string, {n: number; size: number}>();
  return rows.map(row => {
    const size = Buffer.byteLength(JSON.stringify(articleRecord(row))) + 1;
    const part = parts.get(row.object) ?? {n: 1, size: 0};
    if (part.size && part.size + size > 1024 * 1024) {
      part.n++;
      part.size = 0;
    }
    part.size += size;
    parts.set(row.object, part);
    return part.n === 1 ? row : {...row, object: `${row.object}-${part.n}`};
  });
}

/** Blocks separated by blank lines. */
const body = (blocks: readonly string[]) => blocks.join('\n\n');

export function articleRecord(row: ArticleElement): Rec {
  return compact({
    id: row.id,
    k: row.k,
    p: row.p,
    h: row.h,
    d: row.d,
    b: body(row.blocks),
    refs: row.refs,
    by: row.by,
  });
}

export const mapArticles = (
  elements: readonly ArticleElement[],
  keyOf: (row: ArticleElement) => string,
): Mapped[] =>
  [...groupObjects(elements, keyOf)].map(([key, rows]) => ({
    key,
    records: rows.map(row => ({
      form: 'article' as const,
      record: articleRecord(row),
    })),
  }));

/** Runs of letters, marks and digits: what joining or dropping wording would change. */
export const words = (value: string) =>
  value.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

/** The first word of the source that the body lacks, in the source's order. */
function missing(body: string, supplied: string): string | undefined {
  const stored = words(body.replace(/\[\[note:[^\]]*\]\]/g, ' '));
  let at = 0;
  return words(supplied).find(word => {
    while (at < stored.length && stored[at] !== word) at++;
    return at++ >= stored.length;
  });
}

/** Compare each stored article with its element, and its wording with the separately read text. */
export function checkArticles(
  elements: readonly ArticleElement[],
  keyOf: (row: ArticleElement) => string,
  stored: ReadonlyMap<string, Rec[]>,
  preserved?: PreservedFields,
) {
  return compareObjects(
    groupObjects(elements, keyOf),
    stored,
    (row, record, items) => {
      const b = String(record.b ?? '');
      const lost = missing(b, row.supplied);
      if (lost !== undefined)
        items.push({at: row.at, detail: `b: lacks "${lost}" of the source`});
      compareFields(
        record,
        fieldsWithPreserved(
          record,
          [
            ['id', row.id],
            ['k', row.k],
            ['p', row.p],
            ['h', row.h],
            ['d', row.d],
            ['b', b === body(row.blocks) ? record.b : body(row.blocks)],
            ['refs', row.refs],
            ['by', row.by],
          ],
          preserved,
          'by',
        ),
        row.at,
        items,
      );
    },
  );
}
