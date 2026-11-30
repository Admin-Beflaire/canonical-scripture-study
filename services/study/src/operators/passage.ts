import {
  compareUtf8,
  isIdentifier,
  isSafeCount,
  utf8Length,
} from '../read/bytes.ts';
import type {ReaderMappingInput} from '../read/queries.ts';
import type {ReadSession} from '../read/session.ts';
import {ReadError, limitation, type Limitation} from '../read/states.ts';
import {ENVELOPE_RESERVE, type Batch} from '../results/batch.ts';
import {
  resumeContinuation,
  type PositionCheck,
} from '../results/continuation.ts';
import {parseReference} from '../scope/references.ts';
import {
  readerAlias,
  readerBook,
  readerNumberingNotes,
  readerVerses,
} from '../../../../packages/shared/src/reader-catalogue.ts';
import {bookCodes, leftOut, readFrom} from './passage-books.ts';
import {isObject} from './passage-rows.ts';
import type {MappingKey} from './passage-lookup.ts';
import {literaryBatch, type LiteraryCursor} from './passage-literary.ts';
import {nativePassageBatch} from './passage-native.ts';
import {mappingBatch, type MappingContext} from './passage-reader.ts';
import type {PassageWorkload} from './passage-scope.ts';

export {missingRanges} from './passage-native.ts';
export type {PassageWorkload} from './passage-scope.ts';

export const MAX_REFERENCES = 4;

type Reference = ReaderMappingInput['references'][number];

export function normalizePassageWorkload(w: PassageWorkload): PassageWorkload {
  if (
    !Array.isArray(w.references) ||
    w.references.length < 1 ||
    w.references.length > MAX_REFERENCES
  )
    throw new ReadError(
      'invalid_request',
      `Give 1 to ${MAX_REFERENCES} references`,
    );
  for (const ref of w.references) parseReference(ref);
  let sources: string[] | null = null;
  if (w.sources != null) {
    if (
      !Array.isArray(w.sources) ||
      w.sources.length < 1 ||
      w.sources.length > 20 ||
      !w.sources.every(s => isIdentifier(s))
    )
      throw new ReadError(
        'invalid_request',
        'Sources are source revision IDs as listed by the study tool',
      );
    sources = [...new Set(w.sources)].sort(compareUtf8);
  }
  return {
    mode: w.mode,
    depth: w.depth,
    language: w.language,
    references: w.references.map(r => r.trim()),
    sources,
    context: w.context === true,
  };
}

export const PASSAGE_CHECKS: Readonly<Record<string, PositionCheck>> =
  Object.freeze({
    passage(pos: unknown, key: unknown, workload: unknown) {
      const w = workload as PassageWorkload;
      if (key !== null || !pos || typeof pos !== 'object' || Array.isArray(pos))
        return false;
      const p = pos as Record<string, unknown>;
      if (JSON.stringify(Object.keys(p).sort()) !== '["order","ref","source"]')
        return false;
      return (
        Number.isSafeInteger(p.ref) &&
        (p.ref as number) >= 0 &&
        (p.ref as number) < w.references.length &&
        (p.source === '' || isIdentifier(p.source)) &&
        (p.order === -1 || isSafeCount(p.order))
      );
    },
  });

/** Consecutive pieces of one literary unit share one host response while the result allows. */
async function withNextPieces(
  session: ReadSession,
  w: PassageWorkload,
  batch: Batch,
  guidanceVersion: string,
): Promise<Batch> {
  while (
    batch.continuation &&
    isObject(batch.remaining) &&
    batch.remaining.literary_unit === 'continues' &&
    session.budget.canReturn(2048)
  ) {
    let next: Batch;
    try {
      next = await readerPassageBatch(session, w, batch.continuation, {
        guidanceVersion,
        notes: [],
        rules: null,
        reserve: false,
      });
    } catch (error) {
      if (error instanceof ReadError && error.state === 'budget') break;
      throw error;
    }
    const merged = mergedPieces(batch, next);
    if (
      !merged ||
      utf8Length(JSON.stringify(merged)) > session.budget.limits.resultBytes
    )
      break;
    Object.assign(batch, merged);
  }
  return batch;
}

/** Two batches of the same literary unit as one, or null when `next` is not its next piece. */
function mergedPieces(batch: Batch, next: Batch) {
  const currentScope = isObject(batch.context_scope)
    ? batch.context_scope.literary_unit
    : null;
  const nextScope = isObject(next.context_scope)
    ? next.context_scope.literary_unit
    : null;
  if (
    !isObject(currentScope) ||
    !isObject(nextScope) ||
    currentScope.span_id !== nextScope.span_id ||
    currentScope.source_revision_id !== nextScope.source_revision_id ||
    !next.evidence.length
  )
    return null;
  return {
    ...batch,
    evidence: [...batch.evidence, ...next.evidence],
    limitations: [...batch.limitations, ...next.limitations],
    remaining: next.remaining,
    continuation: next.continuation,
    context_scope: {
      literary_unit: {...currentScope, last_part: nextScope.part},
    },
  };
}

/** One bounded batch of passage evidence: the requested verses, and (with context) the rest of
 *  their chapters, in each source's native order. Continues across batches without narrowing. */
export async function passageBatch(
  session: ReadSession,
  workload: PassageWorkload,
  continuation: string | null,
  guidanceVersion: string,
  notes: Limitation[] = [],
  rules: readonly string[] | null = null,
): Promise<Batch> {
  const w = normalizePassageWorkload(workload);
  if (w.mode === 'inspect_source')
    return nativePassageBatch(session, w, continuation, PASSAGE_CHECKS, {
      notes,
      guidanceVersion,
      rules,
    });
  const batch = await readerPassageBatch(session, w, continuation, {
    guidanceVersion,
    notes,
    rules,
    reserve: true,
  });
  return withNextPieces(session, w, batch, guidanceVersion);
}

/** One reader verse with its catalogue book and the same-number native unit names. */
function readerReference(
  book: NonNullable<ReturnType<typeof readerBook>>,
  readerRef: string,
): Reference {
  const aliases = [book.book_id, ...book.aliases].filter(alias =>
    /^[1-4]?[A-Za-z][A-Za-z0-9]*$/.test(alias),
  );
  const [, chapter, verse] = readerRef.split('.');
  return {
    ref: readerRef,
    book: book.book_id,
    chapter: Number(chapter),
    verse: Number(verse),
    native_units: [
      ...new Set(aliases.map(alias => `${alias}.${chapter}.${verse}`)),
    ],
  };
}

/** A requested reference's book and the codes a source's book list may hold it under. */
interface AskedBook {
  book: string;
  codes: string[];
}

/** The reader verses of one reference (its chapters with context), noting renumbered verses;
 *  the asked ones are added to `requested`, its book to `asked`. */
function referenceVerses(
  w: PassageWorkload,
  ref: ReturnType<typeof parseReference>,
  requested: Set<string>,
  numberingNotes: string[],
  asked: AskedBook[],
): Reference[] {
  const book = readerBook(ref.book);
  if (!book)
    throw new ReadError(
      'invalid_request',
      `Unknown reader catalogue book ${ref.book}`,
    );
  asked.push({
    book: book.book_id,
    codes: bookCodes(readerReference(book, `${book.book_id}.1.1`)),
  });
  let verses: string[];
  try {
    const fromAlias = readerAlias(book, ref.from),
      toAlias = readerAlias(book, ref.to);
    for (const alias of [fromAlias, toAlias])
      if (alias && !numberingNotes.includes(alias.note))
        numberingNotes.push(alias.note);
    const resolved = (point: typeof ref.from, alias: typeof fromAlias) => {
      if (!alias) return point;
      const [, chapter, verse] = alias.to.split('.');
      return {chapter: Number(chapter), verse: Number(verse)};
    };
    const from = resolved(ref.from, fromAlias),
      to = resolved(ref.to, toAlias);
    for (const verse of readerVerses(book, from, to)) requested.add(verse);
    verses = w.context
      ? readerVerses(
          book,
          {chapter: ref.from.chapter, verse: null},
          {chapter: ref.to.chapter, verse: null},
        )
      : readerVerses(book, from, to);
  } catch {
    throw new ReadError(
      'invalid_request',
      `Reference ${ref.text} is outside the NRSVA catalogue`,
    );
  }
  return verses.map(readerRef => readerReference(book, readerRef));
}

/** The requested references as reader verses in the NRSVA catalogue. */
function readerReferences(w: PassageWorkload) {
  const refs = w.references.map(parseReference);
  const requested = new Set<string>();
  const numberingNotes: string[] = [];
  const asked: AskedBook[] = [];
  const references = refs.flatMap(ref =>
    referenceVerses(w, ref, requested, numberingNotes, asked),
  );
  for (const note of readerNumberingNotes(requested))
    if (!numberingNotes.includes(note)) numberingNotes.push(note);
  if (references.length > 540)
    throw new ReadError(
      'exceeds_limits',
      'The requested references are too long',
    );
  return {refs, references, requested, numberingNotes, asked};
}

/** Continuation checks of a reader passage: a mapping key, or a literary-unit cursor. */
function readerChecks(
  w: PassageWorkload,
  count: number,
): Readonly<Record<string, PositionCheck>> {
  const optionalId = (v: unknown) => v === '' || isIdentifier(v);
  const step = (v: unknown, max: number) =>
    Number.isSafeInteger(v) && (v as number) >= -1 && (v as number) <= max;
  return {
    reader(pos, key) {
      return (
        key === null &&
        Array.isArray(pos) &&
        pos.length === 6 &&
        step(pos[0], count - 1) &&
        optionalId(pos[1]) &&
        step(pos[2], 1) &&
        step(pos[3], Number.MAX_SAFE_INTEGER) &&
        optionalId(pos[4]) &&
        optionalId(pos[5])
      );
    },
    literary(pos, key) {
      return (
        key === null &&
        w.context &&
        Array.isArray(pos) &&
        pos.length === 4 &&
        optionalId(pos[0]) &&
        optionalId(pos[1]) &&
        step(pos[2], 100000) &&
        isSafeCount(pos[3])
      );
    },
  };
}

/** A named source whose book list lacks a reference's book is not read for it (P14): one
 *  limitation per reference and source, given with the first batch. Without named sources, a
 *  reference no selected source holds is reported once the same way. */
function booksNotHeld(
  session: ReadSession,
  w: PassageWorkload,
  asked: AskedBook[],
): Limitation[] {
  const {books} = session.release;
  return asked.flatMap(({book, codes}, i) => {
    const text = w.references[i];
    if (!w.sources)
      return books && readFrom(books, codes, null)?.length === 0
        ? [
            limitation(
              'missing_evidence',
              text,
              `No selected source holds ${book} in the current release`,
            ),
          ]
        : [];
    return leftOut(books, codes, w.sources).map(source =>
      limitation(
        'missing_evidence',
        text,
        `${source} does not hold ${book}; it is not read for this reference`,
      ),
    );
  });
}

/** The asked verses whose literary units are looked up, each skipping the sources left out for
 *  it; null when no source is read for any of them (P14). */
function literaryReferences(
  session: ReadSession,
  w: PassageWorkload,
  references: Reference[],
  requested: Set<string>,
): Reference[] | null {
  const {books} = session.release;
  const asked = references.filter(ref => requested.has(ref.ref));
  if (
    books &&
    asked.every(ref => readFrom(books, bookCodes(ref), w.sources)?.length === 0)
  )
    return null;
  return asked.map(ref => {
    const skip = leftOut(books, bookCodes(ref), w.sources);
    return skip.length ? {...ref, skip} : ref;
  });
}

/** Unmapped same-number native text is returned only as an explicitly unverified candidate. */
async function readerPassageBatch(
  session: ReadSession,
  w: PassageWorkload,
  continuation: string | null,
  end: {
    guidanceVersion: string;
    notes: Limitation[];
    rules: readonly string[] | null;
    reserve: boolean;
  },
): Promise<Batch> {
  if (session.release.schema_versions.reader_scheme_version !== 'nrsva/1')
    throw new ReadError(
      'unresolved_mapping',
      'The current release does not contain the NRSVA reader catalogue; use source-qualified inspection',
    );
  const {refs, references, requested, numberingNotes, asked} =
    readerReferences(w);
  const state = continuation
    ? await resumeContinuation(
        continuation,
        w,
        readerChecks(w, references.length),
      )
    : null;
  if (end.reserve) session.budget.spendResult(ENVELOPE_RESERVE);
  if (!state) end.notes.push(...booksNotHeld(session, w, asked));
  const ctx: MappingContext = {
    w,
    references,
    refs,
    requested,
    numberingNotes,
    notes: end.notes,
    guidanceVersion: end.guidanceVersion,
    rules: end.rules,
  };
  const literary =
    w.context && (!state || state.op === 'literary')
      ? literaryReferences(session, w, references, requested)
      : null;
  if (literary) {
    const cursor: LiteraryCursor =
      state?.op === 'literary'
        ? (state.pos as LiteraryCursor)
        : ['', '', -1, 0];
    const batch = await literaryBatch(
      session,
      {...ctx, references: literary},
      cursor,
    );
    if (batch) return batch;
    if (!state)
      end.notes.push(
        limitation(
          'missing_evidence',
          'literary_unit',
          'No selected literary-unit boundary matched the requested text; the mapped chapter supplies context',
        ),
      );
  }
  const start: MappingKey =
    state?.op === 'reader'
      ? (state.pos as MappingKey)
      : [-1, '', -1, -1, '', ''];
  return mappingBatch(session, ctx, start);
}
