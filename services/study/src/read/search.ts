import {decodePositions} from '../../../../packages/shared/src/direct-positions.ts';
import {EXACT_KEY, NATIVE_VERSES} from './queries.ts';
import {
  header,
  noteEntries,
  streams,
  verses,
  AMALGAM,
  WORD_FORMATS,
  type Header,
  type Verse,
  type Word,
} from './formats.ts';
import {normalizeKey, scriptOf} from '../scope/keys.ts';
import {locator, prefetch, readText, registered} from './ranges.ts';
import {activeScopes, bound, type Scope} from './scopes.ts';
import type {ReadSession, Row} from './session.ts';
import {
  ReadError,
  interrupted,
  limitation,
  withholding,
  type Limitation,
} from './states.ts';

export const SUPPORTED_LOOKUPS = ['word', 'form', 'lemma', 'grammar'] as const;
export const UNSUPPORTED_LOOKUPS = ['phrase', 'proximity', 'fuzzy'] as const;
export type LookupKind = (typeof SUPPORTED_LOOKUPS)[number];
const METHOD = 'source-rows/2';
/** Scopes whose positions one call decodes; the others are only counted. */
const PAGED_SCOPES = 6;

/** The first hit not yet delivered. */
export interface SearchCursor {
  scope: string;
  language: string;
  ordinal: number;
  offset: number;
}
export interface SearchRequest {
  lookup: LookupKind;
  key: string;
  sources: string[] | null;
  after: SearchCursor | null;
  limit: number;
}
export interface SearchHit {
  source_revision_id: string;
  source: string;
  attribution: unknown;
  coordinate_version: string;
  /** The cited row: its verse span, row, token and the digest of the stored verse. */
  native_reference: unknown;
  /** Whether the searched key stands in the base wording or only in an alternative. */
  reading: 'base' | 'alternative';
  /** Position within the stored verse: the actual attributed row. */
  row: number;
  token: number;
  form: string;
  details: Record<string, unknown>;
  witnesses?: Record<string, unknown>;
  /** The verse's recorded notes that bear on this row or on how it was matched. */
  notes?: Record<string, unknown>[];
  notes_unavailable?: string;
  verse: string;
  resume: SearchCursor;
}
export interface SearchedScope {
  source_revision_id: string;
  source: string;
  scopes: number;
  /** Source rows that carry the key, base and alternative wording together. */
  matches: number;
  /** The occurrences of this batch by where the key stands. */
  delivered_base: number;
  delivered_alternative: number;
  state: 'searched' | 'partial';
}
export interface SearchResult {
  hits: SearchHit[];
  searched: SearchedScope[];
  limitations: Limitation[];
  next: SearchCursor | null;
}
/** The search interface operators use; tests may supply another implementation. */
export interface SearchAdapter {
  search(session: ReadSession, request: SearchRequest): Promise<SearchResult>;
}

/** The namespace languages and stored key of a host's lead. A grammar key names its
 *  language ("greek:N-NSM"); another script has no original-language namespace. */
function keyed(request: SearchRequest): {languages: string[]; key: string} {
  const grammar = request.key.match(/^(greek|hebrew|aramaic):(.+)$/);
  if (request.lookup === 'grammar' && grammar)
    return {languages: [grammar[1]], key: grammar[2]};
  const key = normalizeKey(request.lookup, request.key);
  const script = scriptOf(key);
  if (script === 'greek' || /^G\d/.test(key))
    return {languages: ['greek'], key};
  if (script === 'hebrew' || /^H\d/.test(key))
    return {languages: ['hebrew', 'aramaic'], key};
  return request.lookup === 'grammar'
    ? {languages: ['hebrew', 'aramaic', 'greek'], key}
    : {languages: ['english', 'dutch'], key};
}

interface Namespace {
  scope: Scope;
  language: string;
}

/** Applicable source scopes of a capability, filtered by the named source revisions. */
async function namespaces(session: ReadSession, request: SearchRequest) {
  const capability = `${request.lookup}_exact`;
  const scopes = await activeScopes(session, {
    books: null,
    capability,
    supportedOnly: true,
  });
  const wanted = scopes.filter(
    scope => !request.sources || request.sources.includes(scope.revision),
  );
  const readable = wanted.filter(s => WORD_FORMATS.includes(s.format));
  const unreadable = [
    ...new Set(wanted.filter(s => !readable.includes(s)).map(s => s.sourceKey)),
  ].map(source =>
    limitation(
      'incompatible_index',
      source,
      'This Study does not read the format of this index; it needs a rebuild',
    ),
  );
  if (!readable.length)
    throw new ReadError(
      unreadable.length ? 'incompatible_index' : 'missing_index',
      `No active source offers readable ${request.lookup} search for this request`,
    );
  return {
    all: readable.flatMap(scope =>
      keyed(request).languages.map(language => ({scope, language})),
    ),
    unreadable,
  };
}

const startsAt = (at: Namespace, cursor: SearchCursor) =>
  at.scope.id === cursor.scope && at.language === cursor.language;

async function keyRows(
  session: ReadSession,
  request: SearchRequest,
  all: Namespace[],
  from: number,
) {
  return session.select(EXACT_KEY, {
    requests: JSON.stringify(
      all.map(({scope, language}, index) => ({
        ...bound(scope),
        family: request.lookup,
        language,
        key: keyed(request).key,
        method_version: METHOD,
        capability: `${request.lookup}_exact`,
        after_ordinal:
          index === from && request.after ? request.after.ordinal - 1 : -1,
        limit: index >= from && index < from + PAGED_SCOPES ? 1 : 0,
      })),
    ),
  });
}

/** The match counts and index state of each source an index answered for. */
function counted(all: Namespace[], rows: Row[]) {
  const sources = new Map<string, SearchedScope>();
  const found = new Set<number>();
  for (const row of rows) {
    const index = Number(row.request_index);
    if (row.namespace === null || found.has(index)) continue;
    found.add(index);
    const {scope} = all[index];
    const entry = sources.get(scope.revision) ?? {
      source_revision_id: scope.revision,
      source: scope.sourceKey,
      scopes: 0,
      matches: 0,
      delivered_base: 0,
      delivered_alternative: 0,
      state: 'searched' as const,
    };
    sources.set(scope.revision, entry);
    entry.scopes += 1;
    entry.matches += Number(row.position_count);
    const namespace = JSON.parse(String(row.namespace)) as {state?: string};
    if (
      namespace.state !== 'available' ||
      row.key_gap ||
      Number(row.incomplete_rows)
    )
      entry.state = 'partial';
  }
  return {sources, found};
}

/** What was searched, per source: absent namespaces and gaps are never an empty result. */
function searchedScope(request: SearchRequest, all: Namespace[], rows: Row[]) {
  const {sources, found} = counted(all, rows);
  const missing = new Set<string>();
  for (const [index, {scope, language}] of all.entries()) {
    // A source without this language has no namespace to miss.
    const answered = rows.some(row => Number(row.request_index) === index);
    if (answered && !found.has(index))
      missing.add(
        `${scope.sourceKey} (${scope.book ?? scope.id}, ${language})`,
      );
  }
  const limitations = [...missing]
    .slice(0, 5)
    .map(name =>
      limitation('missing_index', name, 'This extent has no searchable index'),
    );
  for (const source of request.sources ?? [])
    if (!sources.has(source))
      limitations.push(
        limitation('missing_index', source, 'No searchable index for this key'),
      );
  if (!sources.size)
    limitations.push(
      limitation(
        'missing_index',
        request.key,
        'No active source indexes this script or language, so nothing was searched',
      ),
    );
  for (const entry of sources.values())
    if (entry.state === 'partial')
      limitations.push(
        limitation(
          'missing_index',
          entry.source,
          'The index is partial: some source tokens lack analysis, so absence here does not prove absence',
        ),
      );
  return {searched: [...sources.values()], limitations};
}

interface Position {
  at: Namespace;
  ordinal: number;
  offset: number;
  native: number;
  row: number;
  token: number;
}

/** Positions in order from the cursor, up to the limit, and where the next call starts. */
function positions(
  request: SearchRequest,
  all: Namespace[],
  rows: Row[],
  from: number,
): {found: Position[]; next: SearchCursor | null} {
  const found: Position[] = [];
  const cursorOf = (index: number, ordinal: number, offset: number) => ({
    scope: all[index].scope.id,
    language: all[index].language,
    ordinal,
    offset,
  });
  for (let index = from; index < all.length; index++) {
    const mine = rows.filter(row => Number(row.request_index) === index);
    const remaining = Number(mine[0]?.remaining_rows ?? 0);
    if (!remaining) continue;
    // A scope this call did not page starts the next one.
    if (index >= from + PAGED_SCOPES)
      return {found, next: cursorOf(index, 0, 0)};
    const page = mine[0];
    // A recorded gap holds no hits; it is passed, and reported as a partial index.
    const decoded =
      page.kind === 'positions'
        ? decodePositions(
            new Uint8Array(page.positions as ArrayBuffer),
            Number(page.hit_count),
          )
        : [];
    const ordinal = Number(page.ordinal);
    let offset =
      index === from && request.after?.ordinal === ordinal
        ? request.after.offset
        : 0;
    for (; offset < decoded.length; offset++) {
      if (found.length >= request.limit)
        return {found, next: cursorOf(index, ordinal, offset)};
      const [, native, row, , token] = decoded[offset];
      found.push({at: all[index], ordinal, offset, native, row, token});
    }
    if (remaining > 1) return {found, next: cursorOf(index, ordinal + 1, 0)};
  }
  return {found, next: null};
}

interface Reading {
  stream_key: string;
  form: string;
  native_ref: string;
  native_order: number;
  analysis?: Record<string, unknown>;
}

/** Whether one reading is indexed under the searched key: the base reading has the row's
 *  analysis, another reading only its own, and only a word search needs none. */
function carries(
  reading: Reading,
  analysis: Record<string, unknown>,
  request: SearchRequest,
) {
  const {lookup} = request;
  if (lookup !== 'word' && !analysis.tag_origin) return false;
  const stored = {
    word: reading.form,
    form: reading.form,
    lemma: String(analysis.strongs || analysis.lemma || ''),
    grammar: String(analysis.morphology || ''),
  }[lookup];
  return normalizeKey(lookup, stored) === keyed(request).key;
}

/** The witness readings of a row that carry the searched key. */
function matching(head: Header, word: Word, request: SearchRequest) {
  const readings = word.details.readings as Reading[] | undefined;
  return readings?.filter(reading => {
    const analysis =
      reading.stream_key === head.base_stream
        ? word.details
        : (reading.analysis ?? {});
    return carries(reading, analysis, request);
  });
}

const cursorAt = ({at, ordinal, offset}: Position): SearchCursor => ({
  scope: at.scope.id,
  language: at.language,
  ordinal,
  offset,
});

/** What one position opens: the stored verse, the actual row and the recorded notes. */
interface Opened {
  position: Position;
  head: Header;
  verse: Verse;
  word: Word;
  /** The stored verse's own reference and the digest of its bytes. */
  reference: {segments: {unit_id: string}[]};
  digest: string;
}

/** Whether the key stands in the base wording of the row or only beside it. */
function standing(
  head: Header,
  word: Word,
  readings: Reading[] | undefined,
): SearchHit['reading'] {
  const base = readings
    ? readings.some(r => r.stream_key === head.base_stream)
    : word.at !== null;
  return base ? 'base' : 'alternative';
}

/** The exact row: its own span where it stands in the base wording, else the whole verse. */
function cited(opened: Opened, reading: SearchHit['reading']) {
  const {reference, word, position, digest} = opened;
  const [segment] = reference.segments;
  return {
    ...reference,
    ...(reading === 'base' && word.at
      ? {segments: [{...segment, start: word.at[0], end: word.at[1]}]}
      : {}),
    row: position.row,
    token: position.token,
    verse_digest: digest,
  };
}

function hitOf(request: SearchRequest, opened: Opened): SearchHit {
  const {position, head, word, verse} = opened;
  const {scope} = position.at;
  const readings = matching(head, word, request);
  const reading = standing(head, word, readings);
  return {
    source_revision_id: scope.revision,
    source: scope.sourceKey,
    attribution: scope.attribution,
    coordinate_version: scope.coordinate,
    native_reference: cited(opened, reading),
    reading,
    row: position.row,
    token: position.token,
    form: readings?.[0]?.form ?? word.form,
    // The row's readings are in its details once; `matched` points at those that carry the key.
    details: readings
      ? {
          ...word.details,
          matched: readings.map(
            ({stream_key, native_ref, native_order}: Reading) => ({
              stream_key,
              native_ref,
              native_order,
            }),
          ),
        }
      : word.details,
    ...(scope.format === AMALGAM && readings
      ? {
          witnesses: streams(
            head,
            readings.map(r => r.stream_key),
          ),
        }
      : {}),
    verse: verse.text,
    resume: cursorAt(position),
  };
}

type Note = Record<string, unknown>;

/** A verse note narrowed to what bears on this hit: the lemma link that matched it, the
 *  coverage of a matched witness and the variants recorded for the row. */
function bearing(request: SearchRequest, opened: Opened, note: Note): Note[] {
  if (note.kind === 'lexicon_lemma_link')
    return request.lookup === 'lemma' && note.key === keyed(request).key
      ? [note]
      : [];
  if (note.kind === 'witness_coverage')
    return matching(opened.head, opened.word, request)?.some(
      r => r.stream_key === note.stream_key && note.evidence_class !== 'base',
    )
      ? [note]
      : [];
  // An amalgam row carries its own variant readings.
  if (note.kind === 'textual_variant') return [];
  const details = note.details as {words?: {row: number}[]} | undefined;
  if (!details?.words) return [note];
  const {words, ...labels} = details;
  const own = words.filter(entry => entry.row === opened.position.row + 1);
  return own.length || Object.keys(labels).length
    ? [{...note, details: {...labels, words: own}}]
    : [];
}

async function rowNotes(
  session: ReadSession,
  request: SearchRequest,
  opened: Opened,
  rows: Row[],
): Promise<Pick<SearchHit, 'notes' | 'notes_unavailable'>> {
  const notes: Note[] = [];
  let unavailable: string | undefined;
  for (const row of rows) {
    const range = locator(row);
    if (!range) {
      if (row.coverage_state !== 'known_empty')
        unavailable = String(row.gap_reason ?? row.coverage_state);
      continue;
    }
    const text = await readText(session, range);
    for (const note of noteEntries(row.object_format, text, opened.head))
      notes.push(...bearing(request, opened, note));
  }
  return {
    ...(notes.length ? {notes} : {}),
    ...(unavailable ? {notes_unavailable: unavailable} : {}),
  };
}

/** The hit at one position, from the actual stored row of its verse. */
async function hitAt(
  session: ReadSession,
  request: SearchRequest,
  position: Position,
  rows: Row[],
): Promise<SearchHit> {
  const stored = rows.find(row => row.role === 'word_lines');
  const range = stored && locator(stored);
  if (!stored || !range)
    throw new ReadError('corrupt', 'An indexed position has no stored verse');
  const head = await header(session, range);
  const [verse] = verses(
    position.at.scope.format,
    await readText(session, range),
    head,
    String(stored.reference_key),
  );
  const word = verse?.words[position.row];
  if (!word)
    throw new ReadError('corrupt', 'An indexed position has no stored row');
  const opened = {
    position,
    head,
    verse,
    word,
    reference: JSON.parse(String(stored.native_ref_json)),
    digest: range.sha256.slice(0, 16),
  };
  const notes = rows.filter(row => row.role === 'notes');
  return {
    ...hitOf(request, opened),
    ...(await rowNotes(session, request, opened, notes)),
  };
}

/** Opens each position's actual stored row, so edition and witness facts come from the
 *  shard. Stops at the first position it cannot read now, which the next call starts at. */
async function resolve(
  session: ReadSession,
  request: SearchRequest,
  found: Position[],
) {
  const hits: SearchHit[] = [];
  const withheld: Limitation[] = [];
  if (!found.length) return {hits, withheld, stopped: null};
  const wanted = new Map(
    found.map(p => [
      `${p.at.scope.id} ${p.native}`,
      [p.at.scope.id, p.at.scope.basis, p.native],
    ]),
  );
  const rows = await session.select(NATIVE_VERSES, {
    verses: JSON.stringify([...wanted.values()]),
  });
  const of = (position: Position) =>
    rows.filter(
      row =>
        row.scope_id === position.at.scope.id &&
        Number(row.reference_ordinal) === position.native,
    );
  await prefetch(session, registered(found.flatMap(of)));
  for (const position of found) {
    const subject = `${position.at.scope.sourceKey} position ${position.native}`;
    try {
      const hit = await withholding(
        note => withheld.push(note),
        subject,
        () => hitAt(session, request, position, of(position)),
      );
      if (hit) hits.push(hit);
    } catch (error) {
      if (!interrupted(error)) throw error;
      if (error.state === 'temporary_failure')
        withheld.push(limitation(error.state, subject, error.message));
      return {hits, withheld, stopped: cursorAt(position)};
    }
  }
  return {hits, withheld, stopped: null};
}

/** Exact lookup over the active D1 positions: deterministic source and native order. */
export const exactKeySearch: SearchAdapter = {
  async search(session, request) {
    const {all, unreadable} = await namespaces(session, request);
    const from = request.after
      ? all.findIndex(at => startsAt(at, request.after!))
      : 0;
    if (from < 0)
      throw new ReadError(
        'invalid_request',
        'The data changed since this continuation; search again',
      );
    const rows = await keyRows(session, request, all, from);
    const {found, next} = positions(request, all, rows, from);
    const {searched, limitations} = searchedScope(request, all, rows);
    const {hits, withheld, stopped} = await resolve(session, request, found);
    return {
      searched,
      limitations: [...unreadable, ...limitations, ...withheld],
      hits,
      next: stopped ?? next,
    };
  },
};
