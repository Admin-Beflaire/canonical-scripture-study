import {
  nativeBookCodes,
  readerAlias,
  readerBook,
  readerNumberingNotes,
  readerVerses,
} from '../../../../packages/shared/src/reader-catalogue.ts';
import {readerOrder} from '../../../../packages/shared/src/reader-order.ts';
import {
  FIRST_RANGE,
  unitLinks,
  unitRanges,
  type ReferenceQuery,
} from '../read/passages.ts';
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
/** One attributed literary-unit scope and the units linked to the request. */
export interface UnitRead {
  scope: Scope;
  keys: string[];
  assertions: Map<string, Row>;
}
export interface Plan {
  reads: VerseRead[];
  units: UnitRead[];
  /** Active text scopes a unit range may open. */
  targets: Set<string>;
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

/** The literary units linked to the request, and the references they enclose. */
async function literaryUnits(
  session: ReadSession,
  asked: Asked[],
  structures: Scope[],
  targets: Set<string>,
) {
  const units: UnitRead[] = [];
  const found = new Set<number>();
  for (const scope of structures) {
    const keys = asked
      .filter(ref => holds(ref, scope))
      .flatMap(ref => ref.keys);
    if (!keys.length) continue;
    const links = await unitLinks(session, scope, keys);
    if (!links.length) continue;
    const assertions = new Map(links.map(row => [String(row.unit_key), row]));
    const {rows} = await unitRanges(
      session,
      scope,
      [...assertions.keys()],
      FIRST_RANGE,
    );
    for (const i of enclosed(asked, targets, rows)) found.add(i);
    units.push({scope, keys: [...assertions.keys()], assertions});
  }
  return {units, found};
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
  const text = scopes.filter(scope => wanted(scope, w));
  for (const scope of text.filter(s => s.readerScheme !== READER_SCHEME))
    builder.limit(
      limitation(
        'unresolved_mapping',
        scope.sourceKey,
        'Prepared against another reader catalogue; inspect its own numbering',
      ),
    );
  const usable = text.filter(s => s.readerScheme === READER_SCHEME);
  const targets = new Set(usable.map(scope => scope.id));
  const structures = w.context
    ? scopes.filter(s => s.capabilities.includes('literary_context'))
    : [];
  const {units, found} = await literaryUnits(
    session,
    asked,
    structures,
    targets,
  );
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
  return {reads, units, targets, numberingNotes};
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
    for (const scope of scopes)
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
  return {reads, units: [], targets: new Set(), numberingNotes: []};
}
