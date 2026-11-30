import {isIdentifier, sha256Hex} from './bytes.ts';
import {
  artifactFrom,
  readArtifact,
  readVerifiedRange,
  type RegisteredArtifact,
} from './objects.ts';
import type {ReadSession} from './session.ts';
import {ReadError, limitation, type Limitation} from './states.ts';

export interface NativeSegment {
  unit_id: string;
  start: number;
  end: number;
}

/** Exact selected wording for one native span, with its attribution and coordinates.
 *  `text` is null only for a recorded gap. No object key or internal output ID is included. */
export interface SpanEvidence {
  span_id: string;
  source_revision_id: string;
  source_name: string;
  attribution: string;
  kind: string;
  label: string;
  native_order: number;
  coordinate_version: string;
  segments: NativeSegment[];
  basis: Record<string, unknown>;
  reading_kind: string;
  text: string[] | null;
}

export interface SpanRead {
  spans: SpanEvidence[];
  limitations: Limitation[];
  remaining: string[];
}

function json<T>(value: unknown, check: (v: unknown) => boolean): T {
  let parsed: unknown;
  try {
    parsed = typeof value === 'string' ? JSON.parse(value) : undefined;
  } catch {
    parsed = undefined;
  }
  if (!check(parsed))
    throw new ReadError('corrupt', 'Inconsistent evidence record');
  return parsed as T;
}
export const isObject = (v: unknown) =>
  !!v && typeof v === 'object' && !Array.isArray(v);
export const isSegments = (v: unknown) =>
  Array.isArray(v) &&
  v.length > 0 &&
  v.every(
    s =>
      isObject(s) &&
      isIdentifier(s.unit_id) &&
      Number.isSafeInteger(s.start) &&
      Number.isSafeInteger(s.end) &&
      s.start >= 0 &&
      s.end >= s.start,
  );
interface BodyRange {
  segment_ordinal: number;
  artifact_id: string;
  byte_offset: number;
  byte_length: number;
  sha256: string;
}

/** The selected D1 row, never a cache value, supplies all evidence metadata. */
function spanMetadata(row: Record<string, unknown>, id: string): SpanEvidence {
  return {
    span_id: id,
    source_revision_id: String(row.source_revision_id),
    source_name: String(row.source_name),
    attribution: String(row.source_attribution),
    kind: String(row.kind),
    label: String(row.label),
    native_order: Number(row.native_order),
    coordinate_version: String(row.coordinate_version),
    segments: json<NativeSegment[]>(row.segments_json, isSegments),
    basis: json(row.basis_json, isObject),
    reading_kind: String(row.reading_kind),
    text: null,
  };
}

/** Resolves span IDs to exact wording in the current release. Missing, corrupt and
 *  not-yet-read spans are reported separately; valid spans are returned regardless. */
export async function readSpans(
  session: ReadSession,
  ids: string[],
  largeRanges = false,
): Promise<SpanRead> {
  const out: SpanRead = {spans: [], limitations: [], remaining: []};
  const result = await session.queryIfAvailable('spans', {ids});
  if (result === null) return {...out, remaining: [...ids]};
  const {rows} = result;
  const found = new Map(rows.map(row => [row.id as string, row]));
  for (const id of ids) {
    const row = found.get(id);
    if (!row) {
      out.limitations.push(
        limitation(
          'missing_evidence',
          id,
          'Not available in the current release',
        ),
      );
      continue;
    }
    try {
      const evidence = await readSpanRow(session, id, row, largeRanges);
      if (evidence === null) out.remaining.push(id);
      else out.spans.push(evidence);
    } catch (error) {
      if (!(error instanceof ReadError)) throw error;
      if (error.state === 'budget') {
        out.remaining.push(id);
        continue;
      }
      out.limitations.push(limitation(error.state, id, error.message));
    }
  }
  return out;
}

/** Load a verified span body from a row already selected by the caller's D1 query. */
export async function readSpanRow(
  session: ReadSession,
  id: string,
  row: Record<string, unknown>,
  largeRanges = false,
): Promise<SpanEvidence | null> {
  const evidence = spanMetadata(row, id);
  if (row.content_id !== null) {
    if (
      typeof row.exact_text !== 'string' ||
      (await sha256Hex(row.exact_text)) !== row.content_id
    )
      throw new ReadError('corrupt', 'Text payload does not match its digest');
    evidence.text = [row.exact_text];
  } else if (row.reading_kind !== 'gap') {
    const text = await bodyText(
      session,
      row,
      evidence.segments.length,
      largeRanges,
    );
    if (text === null) return null;
    evidence.text = text;
  }
  return evidence;
}

/** Whether the request's remaining R2 allowance covers reading these ranges. A set of ranges that
 *  no fresh request could read is refused (never left remaining for ever); one that only this
 *  request has too little left for is reported as `false`, to be read in a later request. */
export function rangeAllowance(
  session: ReadSession,
  lengths: number[],
  largeRanges: boolean,
  what: string,
): boolean {
  const {r2Reads, r2Bytes, pageBytes} = session.budget.limits;
  const total = lengths.reduce((n, length) => n + length, 0);
  const reads = lengths.reduce(
    (n, length) => n + (largeRanges ? Math.ceil(length / pageBytes) : 1),
    0,
  );
  if (
    reads > r2Reads ||
    total > r2Bytes ||
    (!largeRanges && lengths.some(length => length > pageBytes))
  )
    throw new ReadError(
      'exceeds_limits',
      `This ${what} needs more than one request may read`,
    );
  const used = session.budget.usage();
  return used.r2Reads + reads <= r2Reads && used.r2Bytes + total <= r2Bytes;
}

/** Ordered R2 body ranges for an extracted span. Returns null if the allowance cannot
 *  cover every range, so a span is never returned with part of its wording. */
async function bodyText(
  session: ReadSession,
  row: Record<string, unknown>,
  segmentCount: number,
  largeRanges: boolean,
): Promise<string[] | null> {
  const ranges = json<BodyRange[]>(
    row.body_ranges_json,
    v => Array.isArray(v) && v.length === segmentCount,
  );
  const artifacts = new Map<string, RegisteredArtifact>();
  for (const item of json<Record<string, unknown>[]>(
    row.body_artifacts_json ?? '[]',
    Array.isArray,
  )) {
    const artifact = artifactFrom(item);
    artifacts.set(artifact.id, artifact);
  }
  ranges.forEach((range, i) => {
    if (!isObject(range) || range.segment_ordinal !== i)
      throw new ReadError('corrupt', 'Body ranges out of native segment order');
  });
  if (
    !rangeAllowance(
      session,
      ranges.map(r => r.byte_length),
      largeRanges,
      'span',
    )
  )
    return null;
  const text: string[] = [];
  for (const range of ranges) {
    const artifact = artifacts.get(range.artifact_id);
    if (!artifact)
      throw new ReadError(
        'missing_evidence',
        'Body artifact is not selected in the current release',
      );
    const selected = {
      offset: range.byte_offset,
      length: range.byte_length,
      sha256: range.sha256,
    };
    text.push(
      largeRanges
        ? await readVerifiedRange(session, artifact, selected)
        : await readArtifact(session, artifact, selected),
    );
  }
  return text;
}
