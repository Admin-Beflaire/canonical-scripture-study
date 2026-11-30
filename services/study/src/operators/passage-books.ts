import type {ReaderMappingInput} from '../read/queries.ts';
import type {Books} from '../read/session.ts';

type Reference = ReaderMappingInput['references'][number];

/** The codes a reader verse's book may be listed under: its reader book ID and the native
 *  book aliases of its same-number candidates (such as `Psa` for `Ps`). */
export function bookCodes(
  reference: Pick<Reference, 'book' | 'native_units'>,
): string[] {
  return [
    ...new Set([
      reference.book,
      ...reference.native_units.map(unit => unit.split('.')[0]),
    ]),
  ];
}

/** The sources a reference is not read from (P14): those in scope (the named sources, else
 *  every source with a list) whose book list holds none of its codes. A source without a list
 *  is never left out. */
export function leftOut(
  books: Books | null,
  codes: string[],
  sources: string[] | null,
): string[] {
  if (!books) return [];
  return (sources ?? [...books.keys()]).filter(source => {
    const held = books.get(source);
    return held !== undefined && !codes.some(code => held.has(code));
  });
}

/** The sources a reference is read from, as far as known: the named sources not left out;
 *  without named sources, the sources whose list holds its book. In a release with lists every
 *  source with selected text has one (migration 0021), so these are all of them. Null when
 *  neither sources are named nor lists stored. */
export function readFrom(
  books: Books | null,
  codes: string[],
  sources: string[] | null,
): string[] | null {
  if (!books) return sources;
  const out = new Set(leftOut(books, codes, sources));
  return (sources ?? [...books.keys()]).filter(source => !out.has(source));
}
