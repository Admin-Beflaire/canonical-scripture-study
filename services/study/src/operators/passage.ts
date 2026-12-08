import {isIdentifier, compareUtf8} from '../read/bytes.ts';
import {header, parseJson, verses} from '../read/formats.ts';
import {
  referenceRows,
  rangeKey,
  unitRanges,
  FIRST_RANGE,
  FIRST_ROW,
  type RangeKey,
  type RowKey,
} from '../read/passages.ts';
import {
  covers,
  locator,
  prefetch,
  readText,
  registered,
} from '../read/ranges.ts';
import type {ReadSession, Row} from '../read/session.ts';
import {
  ReadError,
  interrupted,
  limitation,
  type Limitation,
  withholding,
} from '../read/states.ts';
import {BatchBuilder, type Batch, type Part} from '../results/batch.ts';
import {
  continueAt,
  resumedPosition,
  type PositionCheck,
} from '../results/continuation.ts';
import {parseReference} from '../scope/references.ts';
import {verseItem} from './passage-items.ts';
import {
  connects,
  nativePlan,
  readerPlan,
  type PassageWorkload,
  type Plan,
  type UnitRead,
} from './passage-plan.ts';

export type {PassageWorkload} from './passage-plan.ts';
export const MAX_REFERENCES = 4;
/** Ranges read ahead for one page of index rows. */
const AHEAD = 60;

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

/** Where delivery stopped: the stage (verses or units), which read, the key to seek and the
 *  parts of that row already delivered. */
type Cursor = {
  s: 0 | 1;
  i: number;
  t: string;
  a: (number | string)[];
  k: number;
};

const count = (v: unknown) =>
  Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) < 1e6;

const CHECK: PositionCheck = (pos, key) => {
  if (key !== null || !pos || typeof pos !== 'object') return false;
  const p = pos as Cursor;
  return (
    Object.keys(p).sort().join(',') === 'a,i,k,s,t' &&
    (p.s === 0 || p.s === 1) &&
    count(p.i) &&
    count(p.k) &&
    isIdentifier(p.t) &&
    Array.isArray(p.a) &&
    p.a.length === (p.s ? 6 : 5) &&
    p.a.every(v => Number.isSafeInteger(v) || typeof v === 'string')
  );
};

/** Consecutive rows of one verse; a full page may end inside a verse, which waits. */
function grouped(rows: Row[], more: boolean) {
  const groups: {seek: RowKey; rows: Row[]}[] = [];
  for (const row of rows) {
    const seek: RowKey = [
      Number(row.native_order),
      Number(row.reference_ordinal),
      String(row.reference_key),
      '',
      -1,
    ];
    const last = groups.at(-1);
    if (last && JSON.stringify(last.seek) === JSON.stringify(seek))
      last.rows.push(row);
    else groups.push({seek, rows: [row]});
  }
  if (more && groups.length > 1) groups.pop();
  return groups;
}

interface Delivery {
  session: ReadSession;
  w: PassageWorkload;
  plan: Plan;
  builder: BatchBuilder;
  /** The position being delivered, which a spent allowance continues from. */
  at: Cursor;
}

/** One read's verses from the cursor; true when the batch is full. */
async function deliverRead(delivery: Delivery): Promise<boolean> {
  const {session, w, plan, builder, at} = delivery;
  const read = plan.reads[at.i];
  for (;;) {
    const after = at.a as RowKey;
    const {rows, more} = await referenceRows(session, read.scope, {
      ...read.query,
      after,
    });
    // A verse inside a linked unit is read with the unit, so its bytes are read once.
    await prefetch(
      session,
      registered(rows.slice(0, AHEAD)).map(
        of => plan.enclosing.find(unit => covers(unit, of)) ?? of,
      ),
    );
    const groups = grouped(rows, more);
    for (const group of groups) {
      at.a = group.seek;
      const item = await withholding(
        note => builder.limit(note),
        `${read.scope.sourceKey} ${group.seek[2]}`,
        () => verseItem(session, w, builder, read, group.rows),
      );
      const left = item && builder.add(item.head, item.parts, at.k);
      if (left !== null) {
        at.k = left;
        return true;
      }
      at.k = 0;
    }
    if (!more || !groups.length) return false;
    const last = groups.at(-1)!.rows.at(-1)!;
    at.a = [
      Number(last.native_order),
      Number(last.reference_ordinal),
      String(last.reference_key),
      String(last.role),
      Number(last.piece),
    ];
  }
}

/** The verses of one unit range, each with its own citation. */
async function rangeParts(session: ReadSession, row: Row): Promise<Part[]> {
  const range = locator(row);
  if (!range) return [];
  const head = await header(session, range);
  const native = parseJson(String(row.native_ref_json)) as {
    segments: {unit_id: string}[];
  };
  return verses(
    row.object_format,
    await readText(session, range),
    head,
    String(row.unit_key),
  ).map(verse => {
    const segments = native.segments.filter(s => s.unit_id === verse.unit);
    return {
      field: 'verses',
      value: {native_unit: verse.unit, text: verse.text},
      citation: segments.length ? {...native, segments} : native,
    };
  });
}

function unitHead(unit: UnitRead, row: Row) {
  const assertion = unit.assertions.get(String(row.unit_key))!;
  const ends = unit.ends.get(String(row.unit_key));
  return {
    kind: connects(assertion) ? 'relationship' : 'literary_context',
    ...(ends ? {ends} : {}),
    unit: {
      key: row.unit_key,
      kind: assertion.kind,
      level: assertion.level,
      direction: assertion.direction,
      basis: parseJson(String(assertion.basis_json)),
      uncertainty: assertion.uncertainty,
      source: unit.scope.sourceKey,
      source_revision_id: unit.scope.revision,
    },
    participant_role: row.participant_role,
    reader_span: `${row.target_start}-${row.target_end}`,
    source_revision_id: row.source_revision_id,
    source: row.source_key,
    ...(row.object_id ? {} : {gap: row.coverage_state, reason: row.gap_reason}),
  };
}

/** One unit scope's checked ranges from the cursor; true when the batch is full. */
async function deliverUnit(delivery: Delivery): Promise<boolean> {
  const {session, plan, builder, at} = delivery;
  const unit = plan.units[at.i];
  for (;;) {
    const {rows, more} = await unitRanges(
      session,
      unit.scope,
      unit.keys,
      at.a as RangeKey,
    );
    const wanted = (row: Row) => plan.targets.has(String(row.target_scope_id));
    await prefetch(session, registered(rows.filter(wanted).slice(0, AHEAD)));
    for (const row of rows) {
      if (wanted(row)) {
        if (!row.object_id)
          builder.limit(
            limitation(
              'missing_evidence',
              `${row.source_key} ${row.unit_key}`,
              String(row.gap_reason),
            ),
          );
        const parts = await withholding(
          note => builder.limit(note),
          `${row.source_key} ${row.unit_key}`,
          () => rangeParts(session, row),
        );
        const left = parts && builder.add(unitHead(unit, row), parts, at.k);
        if (left !== null) {
          at.k = left;
          return true;
        }
      }
      at.a = rangeKey(row);
      at.k = 0;
    }
    if (!more) return false;
  }
}

const startOf = (plan: Plan, s: 0 | 1, i: number): Cursor => ({
  s,
  i,
  t: (s ? plan.units : plan.reads)[i].scope.id,
  a: [...(s ? FIRST_RANGE : FIRST_ROW)],
  k: 0,
});

/** One read or unit from `at`; the position to continue from when the batch is full, or
 *  the allowance or a provider read stops after something was delivered. */
async function attempt(delivery: Delivery): Promise<Cursor | null> {
  const {at, builder} = delivery;
  try {
    const full = await (at.s ? deliverUnit : deliverRead)(delivery);
    return full ? at : null;
  } catch (error) {
    if (!interrupted(error) || !builder.evidence.length) throw error;
    if (error.state === 'temporary_failure')
      builder.limit(limitation(error.state, 'evidence', error.message));
    return at;
  }
}

/** The reads or units of one stage, from the resumed position. */
async function deliverStage(
  delivery: Omit<Delivery, 'at'>,
  s: 0 | 1,
  resume: Cursor | null,
): Promise<Cursor | null> {
  const list = s ? delivery.plan.units : delivery.plan.reads;
  if (resume && list[resume.i]?.scope.id !== resume.t)
    throw new ReadError(
      'invalid_request',
      'The data changed since this continuation; ask again',
    );
  const first = resume?.i ?? 0;
  for (let i = first; i < list.length; i++) {
    const at =
      resume && i === first ? {...resume} : startOf(delivery.plan, s, i);
    const next = await attempt({...delivery, at});
    if (next) return next;
  }
  return null;
}

/** Delivers verses, then literary context. Returns the position to continue from, or null
 *  when everything was delivered. */
async function deliver(
  delivery: Omit<Delivery, 'at'>,
  from: Cursor | null,
): Promise<Cursor | null> {
  if (!from || from.s === 0) {
    const next = await deliverStage(delivery, 0, from);
    if (next) return next;
  }
  return deliverStage(delivery, 1, from?.s === 1 ? from : null);
}

/** One bounded batch of passage evidence: the requested verses and, with context, their
 *  enclosing literary units or chapter. Continues across batches without narrowing. */
export async function passageBatch(
  session: ReadSession,
  workload: PassageWorkload,
  continuation: string | null,
  guidance: string,
  notes: Limitation[] = [],
): Promise<Batch> {
  const w = normalizePassageWorkload(workload);
  const resumed = await resumedPosition<Cursor>(
    continuation,
    w,
    'passage',
    CHECK,
  );
  const builder = new BatchBuilder(session, notes);
  const plan = await (w.mode === 'inspect_source' ? nativePlan : readerPlan)(
    session,
    w,
    builder,
  );
  const next = await deliver({session, w, plan, builder}, resumed);
  const sources = [...new Set(plan.reads.map(read => read.scope.revision))];
  for (const {scope} of plan.reads)
    if (!builder.coverage.some(c => c.source_revision_id === scope.revision))
      builder.coverage.push({
        source_revision_id: scope.revision,
        capability: 'source_context',
        state: scope.coverage,
        limitation: scope.gap,
      });
  if (!resumed && !next && !builder.evidence.length && plan.reads.length)
    builder.limit(
      limitation(
        'missing_evidence',
        w.references.join('; '),
        'The sources that hold these books have no verse at these references',
      ),
    );
  return builder.finish(w, {
    delivered: {
      references: w.references,
      sources: sources.sort(),
      ...(plan.numberingNotes.length
        ? {numbering_notes: plan.numberingNotes}
        : {}),
    },
    context: plan.units.length
      ? {literary_units: plan.units.flatMap(unit => unit.keys)}
      : null,
    continuation: await continueAt(w, 'passage', next),
    guidance,
  });
}
