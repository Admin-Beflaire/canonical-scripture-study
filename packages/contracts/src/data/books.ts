/** OSIS identifiers of the books of the NRSVA verse list, in canonical order. */
export const READER_BOOKS = [
  ...'Gen Exod Lev Num Deut Josh Judg Ruth 1Sam 2Sam 1Kgs 2Kgs 1Chr 2Chr Ezra Neh Esth Job Ps Prov Eccl Song Isa Jer Lam Ezek Dan Hos Joel Amos Obad Jonah Mic Nah Hab Zeph Hag Zech Mal'.split(
    ' ',
  ),
  ...'Matt Mark Luke John Acts Rom 1Cor 2Cor Gal Eph Phil Col 1Thess 2Thess 1Tim 2Tim Titus Phlm Heb Jas 1Pet 2Pet 1John 2John 3John Jude Rev'.split(
    ' ',
  ),
  ...'Tob Jdt EsthGr Wis Sir Bar EpJer PrAzar Sus Bel 1Macc 2Macc 1Esd PrMan AddPs 3Macc 2Esd 4Macc'.split(
    ' ',
  ),
] as const;

/**
 * Every book identifier a label can carry, in canonical order; a new book is
 * appended. A book outside the NRSVA is addressed only by its native labels.
 */
export const BOOKS = [...READER_BOOKS, 'Odes', 'PssSol'] as const;

export type Book = (typeof BOOKS)[number];

const order = new Map<string, number>(BOOKS.map((book, i) => [book, i]));

export function isBook(value: string): value is Book {
  return order.has(value);
}

/** Position of a book in canonical order, for sorting. */
export function bookOrder(book: string): number {
  const position = order.get(book);
  if (position === undefined) throw new Error(`Unknown book: ${book}`);
  return position;
}
