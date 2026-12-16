import {bookOrder, isBook} from './books.ts';

const PART = /^[0-9A-Za-z]{1,8}$/;

export interface Label {
  book: string;
  chapter: string;
  /** Absent for a chapter label. */
  verse?: string;
}

/** Parse `<book>.<chapter>[.<verse>]`; any other form is rejected. */
export function parseLabel(label: string): Label {
  const parts = label.split('.');
  const [book, chapter, verse] = parts;
  if (
    parts.length < 2 ||
    parts.length > 3 ||
    !isBook(book) ||
    !PART.test(chapter) ||
    (verse !== undefined && !PART.test(verse))
  )
    throw new Error(`Invalid label: ${label}`);
  return verse === undefined ? {book, chapter} : {book, chapter, verse};
}

export function formatLabel({book, chapter, verse}: Label): string {
  return verse === undefined
    ? `${book}.${chapter}`
    : `${book}.${chapter}.${verse}`;
}

/** Numeric prefix, then suffix; a part without digits sorts before numbers. */
export function comparePart(a: string, b: string): number {
  const [, na, sa] = /^(\d*)(.*)$/.exec(a)!;
  const [, nb, sb] = /^(\d*)(.*)$/.exec(b)!;
  const delta = (na ? Number(na) : -1) - (nb ? Number(nb) : -1);
  if (delta) return Math.sign(delta);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

/** Canonical book order, then chapter, then verse; a chapter sorts first. */
export function compareLabels(a: string, b: string): number {
  const x = parseLabel(a);
  const y = parseLabel(b);
  return (
    Math.sign(bookOrder(x.book) - bookOrder(y.book)) ||
    comparePart(x.chapter, y.chapter) ||
    (x.verse === undefined || y.verse === undefined
      ? Number(x.verse !== undefined) - Number(y.verse !== undefined)
      : comparePart(x.verse, y.verse))
  );
}

/** Word position: `<verse label>.<n>`, n the zero-based index in `w`. */
export function wordPosition(verse: string, index: number): string {
  if (!Number.isInteger(index) || index < 0)
    throw new Error(`Invalid word index: ${index}`);
  if (parseLabel(verse).verse === undefined)
    throw new Error(`A word position needs a verse label: ${verse}`);
  return `${verse}.${index}`;
}
