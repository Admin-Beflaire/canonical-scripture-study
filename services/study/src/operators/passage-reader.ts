import {isIdentifier} from '../read/bytes.ts';
import type {ReadSession} from '../read/session.ts';
import {ReadError, limitation, type Limitation} from '../read/states.ts';
import {
  assembleBatch,
  type Batch,
  type EvidenceItem,
  type PassageAnnotation,
} from '../results/batch.ts';
import {encodeContinuation} from '../results/continuation.ts';
import type {PassageRequest} from '../scope/references.ts';
import {
  mappingKey,
  mappingPage,
  type MappingKey,
  type MappingPage,
} from './passage-lookup.ts';
import type {LiteraryContext} from './passage-literary.ts';
import {
  annotationsFor,
  fillBodies,
  parsed,
  toRow,
  type Row,
} from './passage-rows.ts';
import {batchEnd, deliveredScope} from './passage-scope.ts';

/** What a reader-mapping batch reads besides its page: the parsed references and the reader
 *  references the user asked for (the rest is context). */
export interface MappingContext extends LiteraryContext {
  refs: PassageRequest[];
  requested: Set<string>;
}

interface Spans {
  rows: Map<string, Row>;
  pending: Set<Row>;
}

interface Notes {
  annotations: Map<string, PassageAnnotation[]>;
  noted: (span: string) => boolean;
}

interface Reported {
  items: {item: EvidenceItem; key: MappingKey}[];
  mappingLimits: {index: number; limit: Limitation}[];
  processed: MappingKey;
  /** How many of the page's rows this batch reports. */
  count: number;
}

/** The page's mapped spans, with their R2 wording read where the allowance lasts. */
async function mappedSpans(
  session: ReadSession,
  page: MappingPage,
  limits: Limitation[],
): Promise<Spans> {
  const ids = [
    ...new Set(
      page.rows.map(row => row.span_id).filter(value => isIdentifier(value)),
    ),
  ] as string[];
  const found = ids.length
    ? await session.queryIfAvailable('spans', {ids})
    : {rows: [], more: false};
  if (found === null)
    throw new ReadError(
      'budget',
      'Mapped spans could not be read within this request',
    );
  const rows = new Map<string, Row>();
  for (const row of found.rows) {
    try {
      const parsedRow = await toRow(row);
      rows.set(parsedRow.evidence.span_id, parsedRow);
    } catch (error) {
      if (error instanceof ReadError)
        limits.push(limitation(error.state, String(row.id), error.message));
      else throw error;
    }
  }
  const pending = await fillBodies(
    session,
    ids.map(id => rows.get(id)).filter((row): row is Row => row !== undefined),
    limits,
  );
  return {rows, pending};
}

/** The notes of the page's spans: those the lookup rows brought, and the others read now. */
async function mappedNotes(
  session: ReadSession,
  page: MappingPage,
  rows: Map<string, Row>,
  limits: Limitation[],
): Promise<Notes> {
  const others = [...rows.values()].filter(
    row => !page.looked.has(row.evidence.span_id),
  );
  const checked = others.length
    ? await annotationsFor(session, others, true)
    : new Map<string, PassageAnnotation[]>();
  if (checked === null)
    limits.push(
      limitation('budget', 'annotations', 'Textual notes were not supplied'),
    );
  // Notes from lookup rows came with the page; they stay when the other notes cannot be read.
  return {
    annotations: new Map([...(checked ?? []), ...page.notes]),
    noted: (span: string) => checked !== null || page.looked.has(span),
  };
}

/** The statuses of a mapping that has no base wording for its reader verse. */
const GAPS = new Set(['missing', 'ambiguous', 'unresolved']);

/** A mapping without a usable span: its gap, or a span that could not be read. */
function gapLimit(mapping: Record<string, unknown>): Limitation {
  if (!mapping.span_id || GAPS.has(String(mapping.status)))
    return limitation(
      mapping.status === 'uncovered'
        ? 'missing_evidence'
        : 'unresolved_mapping',
      String(mapping.reader_ref),
      `${String(mapping.source_revision_id)}: ${String(mapping.gap_reason ?? 'The mapped native span is not selected')}`,
    );
  return limitation(
    'missing_evidence',
    String(mapping.reader_ref),
    'Mapped span was unavailable or invalid',
  );
}

/** One mapped verse as evidence. */
function mappedItem(
  mapping: Record<string, unknown>,
  row: Row,
  notes: Notes,
  requested: Set<string>,
): EvidenceItem {
  const candidate = mapping.status === 'native_candidate';
  return {
    kind: 'source_text',
    span: row.evidence,
    role: requested.has(String(mapping.reader_ref)) ? 'requested' : 'context',
    ...(candidate
      ? {}
      : {
          reader_reference: String(mapping.reader_ref),
          display_role:
            mapping.role === 'superscription'
              ? ('superscription' as const)
              : ('numbered_text' as const),
        }),
    mapping_status: String(mapping.status),
    mapping_basis: parsed(mapping.basis_json),
    ...(notes.noted(row.evidence.span_id)
      ? {annotations: notes.annotations.get(row.evidence.span_id) ?? []}
      : {}),
  };
}

/** The page's mappings in order, up to the first verse whose wording is still unread: each as
 *  evidence or as a reported gap. */
function report(
  page: MappingPage,
  spans: Spans,
  notes: Notes,
  ctx: MappingContext,
  start: MappingKey,
  limits: Limitation[],
): Reported {
  const out: Reported = {
    items: [],
    mappingLimits: [],
    processed: start,
    count: 0,
  };
  for (const [index, mapping] of page.rows.entries()) {
    const key = mappingKey(mapping);
    const row = mapping.span_id
      ? spans.rows.get(String(mapping.span_id))
      : undefined;
    if (row && spans.pending.has(row)) break;
    out.processed = key;
    out.count = index + 1;
    // A gap is reported even when it carries the notes of a second text's wording: the
    // native verse (no base wording) follows as evidence with those notes.
    if (!row || GAPS.has(String(mapping.status))) {
      const limit = gapLimit(mapping);
      limits.push(limit);
      out.mappingLimits.push({index, limit});
      if (!row) continue;
    }
    if (mapping.status === 'native_candidate') {
      const limit = limitation(
        'missing_evidence',
        String(mapping.reader_ref),
        `${row.evidence.source_revision_id}: No checked mapping with selected native evidence is available`,
      );
      limits.push(limit);
      out.mappingLimits.push({index, limit});
    }
    out.items.push({item: mappedItem(mapping, row, notes, ctx.requested), key});
  }
  return out;
}

/** Where the next batch resumes, and how many page rows this batch reports: after the last
 *  mapping reported, or before the first one whose evidence did not fit (its later gaps are
 *  dropped from this batch and reported again). A page without rows resumes at its end. */
function resumeAfter(
  batch: Batch,
  page: MappingPage,
  reported: Reported,
  deferred: number,
  start: MappingKey,
): {last: MappingKey; count: number} {
  if (!page.rows.length)
    return {last: [page.end, '', -1, -1, '', ''], count: 0};
  if (!deferred) return {last: reported.processed, count: reported.count};
  const firstDeferredKey = reported.items[reported.items.length - deferred].key;
  const cutoff = page.rows.findIndex(
    row => JSON.stringify(mappingKey(row)) === JSON.stringify(firstDeferredKey),
  );
  if (cutoff < 0)
    throw new ReadError(
      'corrupt',
      'Deferred mapping is not in the current page',
    );
  const laterLimits = new Set(
    reported.mappingLimits
      .filter(entry => entry.index >= cutoff)
      .map(entry => entry.limit),
  );
  batch.limitations = batch.limitations.filter(
    limit => !laterLimits.has(limit),
  );
  // Gaps before the deferred evidence were already reported, so resume after them.
  return {
    last: cutoff > 0 ? mappingKey(page.rows[cutoff - 1]) : start,
    count: cutoff,
  };
}

/** The sources of the first `count` page rows. */
const sourcesOf = (page: MappingPage, count: number) =>
  page.rows.slice(0, count).map(row => String(row.source_revision_id));

/** One batch of mapped verses from `start`: the prepared lookup or checked mapping of each
 *  reference and source, with wording and notes, continuing while more remain. */
export async function mappingBatch(
  session: ReadSession,
  ctx: MappingContext,
  start: MappingKey,
): Promise<Batch> {
  const {w} = ctx;
  const page = await mappingPage(session, ctx.references, w.sources, start);
  if (!page)
    throw new ReadError(
      'budget',
      'Reader mapping lookup could not be read within this request',
    );
  const limits: Limitation[] = [...ctx.notes];
  if (!page.rows.length && start[0] === -1 && !page.none)
    limits.push(
      limitation(
        'unresolved_mapping',
        w.references.join(', '),
        'No checked reader mappings are available for these references and sources',
      ),
    );
  const spans = await mappedSpans(session, page, limits);
  const notes = await mappedNotes(session, page, spans.rows, limits);
  const reported = report(page, spans, notes, ctx, start, limits);
  const {batch, deferred} = assembleBatch(
    {
      release_id: session.release.id,
      mode: w.mode,
      depth: w.depth,
      delivered_scope: deliveredScope(
        w,
        ctx.numberingNotes,
        sourcesOf(page, reported.count),
      ),
      context_scope: w.context
        ? {chapters: ctx.refs.map(r => `${r.book} ${r.from.chapter}`)}
        : null,
      evidence: reported.items.map(i => i.item),
      ...batchEnd(limits, ctx.guidanceVersion, ctx.rules),
    },
    session.budget,
  );
  const {last, count} = resumeAfter(
    batch,
    page,
    reported,
    deferred.length,
    start,
  );
  // Only the sources of the rows this batch reports were consulted for it.
  batch.delivered_scope = deliveredScope(
    w,
    ctx.numberingNotes,
    sourcesOf(page, count),
  );
  const more = deferred.length > 0 || spans.pending.size > 0 || page.more;
  if (more && JSON.stringify(last) === JSON.stringify(start))
    throw new ReadError('exceeds_limits', 'No mapping fits in this request');
  if (page.more)
    batch.limitations.push(
      limitation(
        'budget',
        'mapping',
        'The final reference group may be incomplete until continuation',
      ),
    );
  batch.continuation = more
    ? await encodeContinuation(w, {op: 'reader', pos: last, key: null})
    : null;
  batch.remaining = more ? {passage: 'continues'} : null;
  return batch;
}
