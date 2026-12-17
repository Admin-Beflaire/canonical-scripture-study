import {BOOKS} from './books.ts';
import {parseLabel} from './labels.ts';
import type {SchemeMaps} from './reference-intervals.ts';
import {schemeLines} from './reference-intervals.ts';

export interface SchemeSection {
  key: string;
  bytes: Uint8Array;
}

/** Every per-book copy, including empty books, in the same map order. */
export function schemeSections(
  schemes: readonly string[],
  maps: SchemeMaps,
): SchemeSection[] {
  return [...new Set(schemes)]
    .filter(scheme => scheme !== 'nrsva')
    .flatMap(scheme => {
      if (!/^[a-z][a-z0-9-]{1,39}$/.test(scheme))
        throw new Error('Invalid scheme key');
      const sections = new Map(
        BOOKS.map(book => [book as string, [] as string[]]),
      );
      for (const {n, i, nw, r, by} of schemeLines(scheme, maps)) {
        const books = new Set([
          parseLabel(n).book,
          ...(r === null ? [] : [parseLabel(r).book]),
        ]);
        const line = JSON.stringify({n, i, nw, r, by}) + '\n';
        for (const book of books) sections.get(book)!.push(line);
      }
      return [...sections].map(([book, lines]) => ({
        key: `schemes/${scheme}/${book}.ndjson`,
        bytes: new TextEncoder().encode(lines.join('')),
      }));
    });
}
