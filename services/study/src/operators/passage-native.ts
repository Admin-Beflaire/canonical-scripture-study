import {MAX_UNITS} from '../read/queries.ts';
import type {ReadSession} from '../read/session.ts';
import {ReadError, limitation, type Limitation} from '../read/states.ts';
import {
  assembleBatch,
  ENVELOPE_RESERVE,
  type Batch,
  type EvidenceItem,
  type PassageAnnotation,
} from '../results/batch.ts';
import {
  encodeContinuation,
  resumeContinuation,
  type PositionCheck,
} from '../results/continuation.ts';
import {
  nativeBookCodes,
  readerBook,
} from '../../../../packages/shared/src/reader-catalogue.ts';
import {
  candidateUnits,
  contextUnits,
  parseReference,
  type PassageRequest,
} from '../scope/references.ts';
import {annotationsFor, fillBodies, toRow, type Row} from './passage-rows.ts';
import {
  batchEnd,
  deliveredScope,
  type PassageWorkload,
} from './passage-scope.ts';

/** Position: the reference being read and the last delivered verse (source, linear order). */
export interface PassagePosition {
  ref: number;
  source: string;
  order: number;
}

interface NativeItem {
  item: EvidenceItem;
  ref: number;
  source: string;
  order: number;
}

/** Where reading stands after one page: the next position (null when done), and whether this
 *  batch stops here. */
interface Step {
  next: PassagePosition | null;
  stop: boolean;
}

/** Verses missing from a requested range, per source, as readable ranges. `found` are the unit
 *  IDs a source has among the requested candidates. A chapter's real end is unknown, so verses
 *  after the last found one in a chapter are missing only up to an explicit end verse. */
export function missingRanges(ref: PassageRequest, found: string[]): string[] {
  const at = (u: string) => {
    const [, c, v] = u.split('.');
    return [Number(c), Number(v)] as const;
  };
  const sorted = [...new Set(found)]
    .map(at)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: string[] = [];
  const range = (c1: number, v1: number, c2: number, v2: number | null) =>
    out.push(
      v2 === null
        ? `${ref.book} ${c1}:${v1} to the end of chapter ${c1}`
        : c1 === c2
          ? v1 === v2
            ? `${ref.book} ${c1}:${v1}`
            : `${ref.book} ${c1}:${v1}-${v2}`
          : `${ref.book} ${c1}:${v1}-${c2}:${v2}`,
    );
  const first = {c: ref.from.chapter, v: ref.from.verse ?? 1};
  if (!sorted.length) {
    out.push(ref.text);
    return out;
  }
  let [pc, pv] = [first.c, first.v - 1];
  let seen = false; // whether any asked verse was found in chapter pc
  for (const [c, v] of sorted) {
    if (c === pc && v > pv + 1) range(c, pv + 1, c, v - 1);
    else if (c > pc) {
      // Nothing found in the first chapter: its asked verses up to the chapter's end are missing.
      if (!seen) range(pc, pv + 1, pc, null);
      for (let missing = pc + 1; missing < c; missing++)
        out.push(`${ref.book} ${missing}`);
      if (v > 1) range(c, 1, c, v - 1);
    }
    [pc, pv] = [c, v];
    seen = true;
  }
  for (let missing = pc + 1; missing <= ref.to.chapter; missing++)
    out.push(`${ref.book} ${missing}`);
  if (ref.to.verse !== null && pc === ref.to.chapter && pv < ref.to.verse)
    range(pc, pv + 1, pc, ref.to.verse);
  return out;
}

/** Expand only the book code of native candidates, not their verse numbers. */
function nativeUnits(ref: PassageRequest, units: string[]): string[] {
  if (units.length > MAX_UNITS)
    throw new ReadError('invalid_request', 'Too many native verse candidates');
  const book = readerBook(ref.book);
  const codes = book ? nativeBookCodes(book) : [];
  if (!codes.includes(ref.book)) codes.push(ref.book);
  return units.flatMap(unit =>
    codes.map(code => code + unit.slice(ref.book.length)),
  );
}

/** At the start of a reference: which asked verses each source has, so gaps are reported.
 *  False when the D1 allowance is used. */
async function reportPresence(
  session: ReadSession,
  w: PassageWorkload,
  ref: PassageRequest,
  requested: Set<string>,
  limitations: Limitation[],
): Promise<boolean> {
  const input = {units: [...requested], sources: w.sources};
  const presence = await session.queryIfAvailable('unit_presence', input);
  if (presence === null) return false;
  const {rows: present} = presence;
  if (!present.length)
    limitations.push(
      limitation(
        'missing_evidence',
        ref.text,
        w.sources
          ? 'None of the named sources has the asked verses in the current release'
          : 'No selected source has the asked verses in the current release',
      ),
    );
  else if (w.sources) {
    // A named source without any asked verse is reported, not silently left out.
    const has = new Set(present.map(row => String(row.source_revision_id)));
    for (const source of w.sources)
      if (!has.has(source))
        limitations.push(
          limitation(
            'missing_evidence',
            ref.text,
            `${source} has none of the asked verses in the current release`,
          ),
        );
  }
  for (const row of present) {
    const gaps = missingRanges(
      ref,
      String(row.units ?? '')
        .split(',')
        .filter(Boolean),
    );
    if (gaps.length)
      limitations.push(
        limitation(
          'missing_evidence',
          ref.text,
          `${String(row.source_revision_id)} has no verse ${gaps.join(', ')} in the current release`,
        ),
      );
  }
  return true;
}

/** Span records in order; a record that fails its checks is reported and left out. */
export async function checkedRows(
  found: Record<string, unknown>[],
  limitations: Limitation[],
): Promise<Row[]> {
  const rows: Row[] = [];
  for (const r of found) {
    try {
      rows.push(await toRow(r));
    } catch (error) {
      if (error instanceof ReadError)
        limitations.push(
          limitation(error.state, String(r.label ?? r.id), error.message),
        );
      else throw error;
    }
  }
  return rows;
}

/** The position after this page: stop at the first verse whose wording is still unread, go on
 *  within the reference while it has more rows, else go to the next reference. */
function advance(
  next: PassagePosition,
  deliverable: Row[],
  firstPending: number,
  found: {rows: Record<string, unknown>[]; more: boolean},
  references: number,
): Step {
  const last = deliverable.at(-1);
  if (firstPending >= 0)
    return {
      stop: true,
      next: last
        ? {
            ref: next.ref,
            source: last.evidence.source_revision_id,
            order: last.order,
          }
        : next,
    };
  if (found.more) {
    // Resume after the last row of this page (a withheld record is reported, not re-read).
    const tail: Record<string, unknown> = found.rows.at(-1)!;
    return {
      stop: false,
      next: {
        ref: next.ref,
        source: String(tail.source_revision_id),
        order: Number(tail.start_order),
      },
    };
  }
  return {
    stop: false,
    next:
      next.ref + 1 < references
        ? {ref: next.ref + 1, source: '', order: -1}
        : null,
  };
}

/** One page of a reference's verses in native order, with their wording and notes. */
async function readStep(
  session: ReadSession,
  w: PassageWorkload,
  refs: PassageRequest[],
  next: PassagePosition,
  items: NativeItem[],
  limitations: Limitation[],
): Promise<Step> {
  const ref: PassageRequest = refs[next.ref];
  const requested = new Set(nativeUnits(ref, candidateUnits(ref)));
  const units = w.context
    ? nativeUnits(ref, contextUnits(ref))
    : [...requested];
  if (
    next.source === '' &&
    next.order === -1 &&
    !(await reportPresence(session, w, ref, requested, limitations))
  )
    return {next, stop: true};
  const spans = await session.queryIfAvailable('unit_spans', {
    units,
    sources: w.sources,
    after: [next.source, next.order],
  });
  if (spans === null) return {next, stop: true};
  const rows = await checkedRows(spans.rows, limitations);
  const pending = await fillBodies(session, rows, limitations);
  // A verse is never delivered after one whose wording is still unread: stop at the first pending verse.
  const firstPending = rows.findIndex(r => pending.has(r));
  const deliverable = firstPending < 0 ? rows : rows.slice(0, firstPending);
  const annotations = deliverable.length
    ? await annotationsFor(session, deliverable)
    : new Map<string, PassageAnnotation[]>();
  if (annotations === null) {
    // Verses are not delivered without their notes: the next batch reads them again with notes.
    if (items.length) return {next, stop: true};
    limitations.push(
      limitation(
        'budget',
        'annotations',
        'Textual notes for these verses could not be read and are not supplied',
      ),
    );
  }
  for (const row of deliverable)
    items.push({
      item: {
        kind: 'source_text',
        span: row.evidence,
        role: requested.has(row.evidence.segments[0].unit_id)
          ? 'requested'
          : 'context',
        ...(annotations
          ? {annotations: annotations.get(row.evidence.span_id) ?? []}
          : {}),
      },
      ref: next.ref,
      source: row.evidence.source_revision_id,
      order: row.order,
    });
  return advance(next, deliverable, firstPending, spans, refs.length);
}

/** The batch of the verses read, resuming after the last verse actually delivered. */
async function nativeBatch(
  session: ReadSession,
  w: PassageWorkload,
  refs: PassageRequest[],
  read: {pos: PassagePosition; next: PassagePosition | null},
  items: NativeItem[],
  end: ReturnType<typeof batchEnd>,
): Promise<Batch> {
  const {batch, deferred} = assembleBatch(
    {
      release_id: session.release.id,
      mode: w.mode,
      depth: w.depth,
      delivered_scope: deliveredScope(w, [], w.sources ?? []),
      context_scope: w.context
        ? {
            chapters: refs.map(
              r =>
                `${r.book} ${r.from.chapter}${r.to.chapter !== r.from.chapter ? `-${r.to.chapter}` : ''}`,
            ),
            note: 'No literary-unit boundaries are recorded for these sources yet; the context is the whole chapter.',
          }
        : null,
      evidence: items.map(x => x.item),
      ...end,
    },
    session.budget,
  );
  const {pos} = read;
  const delivered = items.slice(0, items.length - deferred.length);
  let resume: PassagePosition | null = read.next;
  if (deferred.length) {
    const last = delivered.at(-1);
    resume = last
      ? {ref: last.ref, source: last.source, order: last.order}
      : pos;
  }
  if (
    resume &&
    delivered.length === 0 &&
    resume.ref === pos.ref &&
    resume.source === pos.source &&
    resume.order === pos.order
  )
    throw new ReadError(
      'exceeds_limits',
      'Not one verse of this passage fits a batch',
    );
  batch.continuation = resume
    ? await encodeContinuation(w, {op: 'passage', pos: resume, key: null})
    : null;
  batch.remaining = resume
    ? {passage: 'continues', reference: w.references[resume.ref]}
    : null;
  return batch;
}

/** Source-qualified inspection: one named source's verses in its own numbering, in native
 *  order, read while the request allowance lasts. */
export async function nativePassageBatch(
  session: ReadSession,
  w: PassageWorkload,
  continuation: string | null,
  checks: Readonly<Record<string, PositionCheck>>,
  end: {
    notes: Limitation[];
    guidanceVersion: string;
    rules: readonly string[] | null;
  },
): Promise<Batch> {
  if (!w.sources || w.sources.length !== 1)
    throw new ReadError(
      'invalid_request',
      'Native source inspection requires exactly one source revision',
    );
  const refs: PassageRequest[] = w.references.map(parseReference);
  let pos: PassagePosition = {ref: 0, source: '', order: -1};
  if (continuation !== null)
    pos = (await resumeContinuation(continuation, w, checks))
      .pos as PassagePosition;
  session.budget.spendResult(ENVELOPE_RESERVE);
  const limitations: Limitation[] = [...end.notes];
  const items: NativeItem[] = [];
  let next: PassagePosition | null = pos;
  // Read references in order while the request allowance lasts.
  while (next) {
    if (
      items.length &&
      session.budget.usage().r2Reads >= session.budget.limits.r2Reads
    )
      break;
    const step = await readStep(session, w, refs, next, items, limitations);
    next = step.next;
    if (step.stop) break;
  }
  return nativeBatch(
    session,
    w,
    refs,
    {pos, next},
    items,
    batchEnd(limitations, end.guidanceVersion, end.rules),
  );
}
