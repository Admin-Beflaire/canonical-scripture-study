import {
  nativeBookCodes,
  readerAlias,
  readerBook,
  readerNumberingNotes,
  readerVerses,
} from '../../../../packages/shared/src/reader-catalogue.ts';
import {readerOrder} from '../../../../packages/shared/src/reader-order.ts';
import {TEXT_FORMATS} from '../read/formats.ts';
import {
  allUnitRanges,
  unitLinks,
  unitMembers,
  unitOverlap,
  type ReferenceQuery,
} from '../read/passages.ts';
import {registered, type Locator} from '../read/ranges.ts';
import {
  activeScopes,
  sourceScopes,
  READER_SCHEME,
  type Scope,
} from '../read/scopes.ts';
import type {ReadSession, Row} from '../read/session.ts';
import {ReadError, limitation} from '../read/states.ts';
import type {BatchBuilder} from '../results/batch.ts';
import {candidateUnits, parseReference} from '../scope/references.ts';

/** The passage part of a Study workload. */
export interface PassageWorkload {
  mode: string;
  depth: string;
  language: string;
  references: string[];
  sources: string[] | null;
  context: boolean;
}

/** One scope's seek for one requested reference. */
export interface VerseRead {
  scope: Scope;
  query: Omit<ReferenceQuery, 'after'>;
  /** Reader keys asked for; null when reading a source's own numbering. */
  requested: Set<string> | null;
}
/** One end of a recorded connection between passages. */
export interface End {
  role: unknown;
  reader_span: string;
}
/** One attributed literary-unit scope and the units linked to the request. */
export interface UnitRead {
  scope: Scope;
  keys: string[];
  assertions: Map<string, Row>;
  /** The ordered ends of the units that connect passages. */
  ends: Map<string, End[]>;
}
export interface Plan {
  reads: VerseRead[];
  units: UnitRead[];
  /** Active text scopes a unit range may open. */
  targets: Set<string>;
  /** The ranges of the linked units, read instead of the verses they contain. */
  enclosing: Locator[];
  numberingNotes: string[];
}

interface Asked {
  text: string;
  book: string;
  aliases: string[];
  keys: string[];
  chapterKeys: string[];
}

const SUPPLEMENTS = ['commentary', 'background'];
/** Assertion kinds that connect passages; they are not the context a passage sits in. */
const CONNECTIONS = ['quotation', 'allusion', 'parallel', 'cross_reference'];
export const connects = (assertion: Row) =>
  CONNECTIONS.includes(String(assertion.kind));

/** One reference as NRSVA reader verses, applying the declared alternate numbering. */
function readerAsked(text: string, numberingNotes: string[]): Asked {
  const ref = parseReference(text);
  const book = readerBook(ref.book);
  if (!book)
    throw new ReadError(
      'invalid_request',
      `Unknown reader catalogue book ${ref.book}`,
    );
  const resolved = (point: typeof ref.from) => {
    const alias = readerAlias(book, point);
    if (!alias) return point;
    if (!numberingNotes.includes(alias.note)) numberingNotes.push(alias.note);
    const [, chapter, verse] = alias.to.split('.');
    return {chapter: Number(chapter), verse: Number(verse)};
  };
  try {
    return {
      text,
      book: book.book_id,
      aliases: nativeBookCodes(book),
      keys: readerVerses(book, resolved(ref.from), resolved(ref.to)),
      chapterKeys: readerVerses(
        book,
        {chapter: ref.from.chapter, verse: null},
        {chapter: ref.to.chapter, verse: null},
      ),
    };
  } catch {
    throw new ReadError(
      'invalid_request',
      `Reference ${ref.text} is outside the NRSVA catalogue`,
    );
  }
}

/** Original texts always; translations for comparison; commentary and background for
 *  interpretive modes. Named sources are read whatever their kind. */
function wanted(scope: Scope, w: PassageWorkload) {
  if (!scope.capabilities.includes('source_context')) return false;
  if (w.sources) return w.sources.includes(scope.revision);
  if (scope.kind === 'translation') return w.mode === 'comparison';
  if (SUPPLEMENTS.includes(scope.kind))
    return ['exegesis', 'theme', 'comparison'].includes(w.mode);
  return true;
}

const holds = (asked: Asked, scope: Scope) =>
  asked.aliases.includes(String(scope.book));

/** Which references a unit span of an active target encloses. */
function enclosed(asked: Asked[], targets: Set<string>, rows: Row[]) {
  const found = new Set<number>();
  for (const row of rows) {
    if (!targets.has(String(row.target_scope_id))) continue;
    const start = readerOrder(String(row.target_start));
    const end = readerOrder(String(row.target_end));
    asked.forEach((ref, i) => {
      const first = readerOrder(ref.keys[0]);
      const last = readerOrder(ref.keys.at(-1)!);
      if (
        ref.aliases.includes(String(row.target_book)) &&
        start! <= first! &&
        end! >= last!
      )
        found.add(i);
    });
  }
  return found;
}

/** The reader-order intervals the linked units span in the asked books, merged. */
function accounts(asked: Asked[], targets: Set<string>, rows: Row[]) {
  const books = new Map<string, [number, number][]>();
  const spans = rows
    .filter(row => targets.has(String(row.target_scope_id)))
    .map(row => ({
      book: String(row.target_book),
      first: readerOrder(String(row.target_start)),
      last: readerOrder(String(row.target_end)),
    }))
    .filter(
      (span): span is {book: string; first: number; last: number} =>
        span.first !== undefined &&
        span.last !== undefined &&
        asked.some(ref => ref.aliases.includes(span.book)),
    )
    .sort((a, b) => a.first - b.first);
  for (const {book, first, last} of spans) {
    const merged = books.get(book) ?? [];
    books.set(book, merged);
    const open = merged.at(-1);
    if (open && first <= open[1] + 1) open[1] = Math.max(open[1], last);
    else merged.push([first, last]);
  }
  return books;
}

/** Adds the units that overlap the accounts and orders all units largest first, so an
 *  enclosing range is read before the ranges inside it. */
async function overlapping(
  session: ReadSession,
  scope: Scope,
  assertions: Map<string, Row>,
  books: Map<string, [number, number][]>,
): Promise<string[]> {
  const spans = new Map<string, Map<unknown, number>>();
  for (const [book, intervals] of books)
    for (const interval of intervals)
      for (const row of await unitOverlap(session, scope, book, interval)) {
        const key = String(row.unit_key);
        if (!assertions.has(key)) assertions.set(key, row);
        const pieces = spans.get(key) ?? new Map<unknown, number>();
        pieces.set(
          row.piece,
          Number(row.target_end_ordinal) - Number(row.target_start_ordinal),
        );
        spans.set(key, pieces);
      }
  const size = (key: string) =>
    [...(spans.get(key)?.values() ?? [])].reduce((a, b) => a + b + 1, 0);
  return [...assertions.keys()].sort(
    (a, b) => size(b) - size(a) || (a < b ? -1 : 1),
  );
}

/** The literary units and connections linked to the request or nested in or overlapping
 *  its units, from every unit source, and the references the units enclose. */
async function literaryUnits(
  session: ReadSession,
  asked: Asked[],
  structures: Scope[],
  targets: Set<string>,
) {
  const holding = structures.filter(scope =>
    asked.some(ref => holds(ref, scope)),
  );
  const linked: {assertions: Map<string, Row>; rows: Row[]}[] = [];
  for (const scope of holding) {
    const keys = asked
      .filter(ref => holds(ref, scope))
      .flatMap(ref => ref.keys);
    const links = await unitLinks(session, scope, keys);
    const assertions = new Map(links.map(row => [String(row.unit_key), row]));
    const rows = assertions.size
      ? await allUnitRanges(session, scope, [...assertions.keys()])
      : [];
    linked.push({assertions, rows});
  }
  const rows = linked.flatMap(({assertions, rows}) =>
    rows.filter(row => !connects(assertions.get(String(row.unit_key))!)),
  );
  const books = accounts(asked, targets, rows);
  const units: UnitRead[] = [];
  for (const [i, scope] of holding.entries()) {
    const {assertions} = linked[i];
    const keys = await overlapping(session, scope, assertions, books);
    if (keys.length)
      units.push({scope, keys, assertions, ends: new Map<string, End[]>()});
  }
  const enclosing = registered(
    rows.filter(row => targets.has(String(row.target_scope_id))),
  ).sort((a, b) => b.length - a.length);
  return {units, enclosing, found: enclosed(asked, targets, rows)};
}

/** The ends of the connections found, and the text sources of every book they name, so
 *  each end an active source holds is read and a missing one is stated. */
async function followEnds(
  session: ReadSession,
  w: PassageWorkload,
  units: UnitRead[],
  targets: Set<string>,
  builder: BatchBuilder,
) {
  const ends: {subject: string; book: string}[] = [];
  for (const unit of units) {
    const keys = unit.keys.filter(key => connects(unit.assertions.get(key)!));
    if (!keys.length) continue;
    for (const row of await unitMembers(session, unit.scope, keys)) {
      const key = String(row.unit_key);
      const span = `${row.target_start}-${row.target_end}`;
      unit.ends.set(key, [
        ...(unit.ends.get(key) ?? []),
        {role: row.participant_role, reader_span: span},
      ]);
      ends.push({
        subject: `${unit.scope.sourceKey} ${key} ${span}`,
        book: String(row.target_book),
      });
    }
  }
  if (!ends.length) {
    if (['comparison', 'theme'].includes(w.mode) && w.context)
      builder.limit(
        limitation(
          'missing_evidence',
          'relationships',
          'The active data records no quotation, allusion or parallel for these verses; this does not show that there is none',
        ),
      );
    return;
  }
  const scopes = await activeScopes(session, {
    books: [...new Set(ends.map(end => end.book))],
    capability: 'source_context',
    supportedOnly: false,
  });
  const held = textScopes(scopes, w, builder);
  for (const scope of held) targets.add(scope.id);
  for (const end of ends)
    if (!held.some(scope => scope.book === end.book))
      builder.limit(
        limitation(
          'missing_evidence',
          end.subject,
          'No active text supplies this end of the recorded connection',
        ),
      );
}

/** What no active source supplies for the request, stated rather than left empty. */
function missing(
  w: PassageWorkload,
  asked: Asked[],
  text: Scope[],
  builder: BatchBuilder,
) {
  for (const ref of asked) {
    const held = text.filter(scope => holds(ref, scope));
    if (!held.length)
      builder.limit(
        limitation(
          'missing_evidence',
          ref.text,
          `No active source holds ${ref.book} for this request`,
        ),
      );
    for (const source of w.sources ?? [])
      if (!held.some(scope => scope.revision === source))
        builder.limit(
          limitation(
            'missing_evidence',
            ref.text,
            `${source} does not hold ${ref.book}; it is not read for this reference`,
          ),
        );
    if (w.mode === 'comparison' && !held.some(s => s.kind === 'translation'))
      builder.limit(
        limitation(
          'missing_evidence',
          'translations',
          `No admitted translation covers ${ref.book} in the active data`,
        ),
      );
    if (
      ['exegesis', 'theme'].includes(w.mode) &&
      !held.some(scope => SUPPLEMENTS.includes(scope.kind))
    )
      builder.limit(
        limitation(
          'missing_evidence',
          'commentary and background',
          `No admitted commentary or background source covers ${ref.book}`,
        ),
      );
  }
}

/** The scopes whose format this Study reads; the others need a rebuild. */
function readable(scopes: Scope[], builder: BatchBuilder) {
  return scopes.filter(scope => {
    const reads = TEXT_FORMATS.includes(scope.format);
    if (!reads)
      builder.limit(
        limitation(
          'incompatible_index',
          scope.sourceKey,
          'This Study does not read the format of this source; it needs a rebuild',
        ),
      );
    return reads;
  });
}

/** The text sources among these scopes that a reader request reads. */
function textScopes(
  scopes: Scope[],
  w: PassageWorkload,
  builder: BatchBuilder,
) {
  const text = readable(
    scopes.filter(scope => wanted(scope, w)),
    builder,
  );
  for (const scope of text.filter(s => s.readerScheme !== READER_SCHEME))
    builder.limit(
      limitation(
        'unresolved_mapping',
        scope.sourceKey,
        'Prepared against another reader catalogue; inspect its own numbering',
      ),
    );
  return text.filter(s => s.readerScheme === READER_SCHEME);
}

/** Resolve reader references to the active text scopes and literary units. */
export async function readerPlan(
  session: ReadSession,
  w: PassageWorkload,
  builder: BatchBuilder,
): Promise<Plan> {
  const numberingNotes: string[] = [];
  const asked = w.references.map(ref => readerAsked(ref, numberingNotes));
  for (const note of readerNumberingNotes(asked.flatMap(ref => ref.keys)))
    if (!numberingNotes.includes(note)) numberingNotes.push(note);
  const scopes = await activeScopes(session, {
    books: [...new Set(asked.flatMap(ref => ref.aliases))],
    capability: 'source_context',
    supportedOnly: false,
  });
  const usable = textScopes(scopes, w, builder);
  const targets = new Set(usable.map(scope => scope.id));
  const structures = w.context
    ? scopes.filter(s => s.capabilities.includes('literary_context'))
    : [];
  const {units, enclosing, found} = await literaryUnits(
    session,
    asked,
    structures,
    targets,
  );
  await followEnds(session, w, units, targets, builder);
  missing(w, asked, usable, builder);
  const reads = asked.flatMap((ref, i) => {
    const chapter = w.context && !found.has(i);
    if (chapter)
      builder.limit(
        limitation(
          'missing_evidence',
          'literary_unit',
          `No literary-unit boundary encloses ${ref.text}; the chapter supplies context`,
        ),
      );
    const keys = chapter ? ref.chapterKeys : ref.keys;
    return usable
      .filter(scope => holds(ref, scope))
      .map(scope => ({
        scope,
        query: {
          scheme: READER_SCHEME,
          keys: null,
          first: readerOrder(keys[0])!,
          last: readerOrder(keys.at(-1)!)!,
        },
        requested: new Set(ref.keys),
      }));
  });
  return {reads, units, targets, enclosing, numberingNotes};
}

/** Source-qualified native references, for inspection and for reopening a citation. */
export async function nativePlan(
  session: ReadSession,
  w: PassageWorkload,
  builder: BatchBuilder,
): Promise<Plan> {
  if (w.sources?.length !== 1)
    throw new ReadError(
      'invalid_request',
      'Native inspection takes exactly one source revision in sources',
    );
  const reads: VerseRead[] = [];
  for (const text of w.references) {
    const ref = parseReference(text);
    const book = readerBook(ref.book);
    const scopes = await sourceScopes(session, w.sources[0], [
      ...new Set([ref.book, ...(book ? nativeBookCodes(book) : [])]),
    ]);
    if (!scopes.length)
      builder.limit(
        limitation(
          'missing_evidence',
          text,
          `${w.sources[0]} does not hold ${ref.book} in the active data`,
        ),
      );
    for (const scope of readable(scopes, builder))
      reads.push({
        scope,
        query: {
          scheme: scope.coordinate,
          keys: candidateUnits({...ref, book: scope.book!}),
          first: 0,
          last: 0,
        },
        requested: null,
      });
  }
  return {
    reads,
    units: [],
    targets: new Set(),
    enclosing: [],
    numberingNotes: [],
  };
}
