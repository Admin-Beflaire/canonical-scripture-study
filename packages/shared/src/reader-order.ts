import catalogue from '../../../schemas/reader-references/nrsva-1.json' with {type: 'json'};

let orders: Map<string, number> | null = null;

function catalogueOrders(): Map<string, number> {
  const found = new Map<string, number>();
  for (const book of catalogue.books) {
    const overrides: Record<string, number> =
      'first_verse_overrides' in book
        ? (book.first_verse_overrides as Record<string, number>)
        : {};
    book.last_verses.forEach((last, at) => {
      const chapter = at + 1;
      for (let verse = overrides[String(chapter)] ?? 1; verse <= last; verse++)
        found.set(`${book.book_id}.${chapter}.${verse}`, found.size);
    });
  }
  return found;
}

/** Reader order: an anchor's position in the whole catalogue (books, chapters and verses in
 *  catalogue order, from 0), as Data Preparation numbers the prepared passage lookup
 *  (`reader_orders` in prepare/reader_references.py). */
export function readerOrder(reference: string): number | undefined {
  orders ??= catalogueOrders();
  return orders.get(reference);
}
