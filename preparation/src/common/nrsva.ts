import type {VerseList} from '@css/contracts/src/data/index.ts';
import nrsva from '@css/contracts/src/data/nrsva.json' with {type: 'json'};

/** The NRSVA verse list of `packages/contracts/` (Source Records §2.2). */
export const NRSVA: VerseList = (nrsva as unknown as {books: VerseList}).books;
