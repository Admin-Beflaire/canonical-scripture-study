/** Preserved records: read, validate, content identity and application (Source Records §2.10). */
import {createHash} from 'node:crypto';
import type {SourceKind} from '@css/contracts/src/data/index.ts';
import type {Context, Mapped, Rec} from '../context.ts';
import {OpError} from '../errors.ts';
import type {Item} from '../errors.ts';
import {parseNdjson, recordsKey} from './keys.ts';

export type RecordFile = 'corrections' | 'enrichments' | 'word-spans';

export async function readRecordFile(
  ctx: Context,
  id: string,
  file: RecordFile,
): Promise<Rec[]> {
  const bytes = await ctx.maintenance.get(recordsKey(id, file));
  return bytes ? parseNdjson(bytes) : [];
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map(key => [key, canonical((value as Rec)[key])]),
  );
}

/** `c-` or `e-` and 12 hex of the SHA-256 of the line without id, date, evidence and status. */
export function contentId(prefix: 'c' | 'e', line: Rec): string {
  const {
    id: _id,
    date: _date,
    evidence: _evidence,
    status: _status,
    ...rest
  } = line;
  void [_id, _date, _evidence, _status];
  const digest = createHash('sha256')
    .update(JSON.stringify(canonical(rest)))
    .digest('hex');
  return `${prefix}-${digest.slice(0, 12)}`;
}

interface Target {
  record: Rec;
  /** The word for a word-position target. */
  word?: Rec;
  index?: number;
}

/** Index the mapped records by every target form that names exactly one record. */
function targets(kind: SourceKind, objects: readonly Mapped[]) {
  const byTarget = new Map<string, Target>();
  for (const {records} of objects) {
    const counts = new Map<string, number>();
    for (const {record} of records) {
      if (kind !== 'text') {
        byTarget.set(String(record.id), {record});
        continue;
      }
      const label = String(record.r);
      if (record.k === 'h' || record.k === 't') {
        const n = (counts.get(`${label}/${record.k}`) ?? 0) + 1;
        counts.set(`${label}/${record.k}`, n);
        byTarget.set(`${label}/${record.k}${n}`, {record});
        continue;
      }
      byTarget.set(label, {record});
      ((record.w ?? []) as Rec[]).forEach((word, index) =>
        byTarget.set(`${label}.${index}`, {record, word, index}),
      );
    }
  }
  return byTarget;
}

const sameValue = (a: unknown, b: unknown) =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

const byId = (a: Rec, b: Rec) => (String(a.id) < String(b.id) ? -1 : 1);

function push(target: Rec, field: string, value: Rec): void {
  target[field] = [...((target[field] as Rec[] | undefined) ?? []), value];
}

/**
 * Attach active corrections as `cor` notes and apply enrichments, in id order,
 * to the mapped records. Supplied values are never changed. Every correction
 * whose target's `field` does not hold `reads` is reported before anything is written.
 */
export function applyRecords(
  kind: SourceKind,
  objects: Mapped[],
  corrections: readonly Rec[],
  enrichments: readonly Rec[],
): Mapped[] {
  const index = targets(kind, objects);
  const failures: Item[] = [];
  for (const line of corrections
    .filter(c => c.status === 'active')
    .sort(byId)) {
    const target = index.get(String(line.at));
    const holder = target?.word ?? target?.record;
    if (
      !target ||
      !holder ||
      !sameValue(holder[String(line.field)], line.reads)
    ) {
      failures.push({
        at: String(line.at),
        detail: `correction ${String(line.id)} does not apply: ${String(line.field)} does not hold its reading`,
      });
      continue;
    }
    push(target.record, 'n', {
      t: 'cor',
      b: line.note,
      ...(target.word ? {at: target.index} : {}),
      f: line.field,
      ...(line.proposes === undefined ? {} : {x: line.proposes}),
      c: line.id,
      by: line.by,
    });
  }
  for (const line of [...enrichments].sort(byId)) {
    const target = index.get(String(line.at));
    if (!target) {
      failures.push({
        at: String(line.at),
        detail: `enrichment ${String(line.id)} has no target`,
      });
      continue;
    }
    push(target.word ?? target.record, 'e', {by: line.by, ...(line.e as Rec)});
  }
  if (failures.length)
    throw new OpError(
      'correction',
      `${failures.length} preserved records do not apply`,
      failures,
    );
  return objects;
}
