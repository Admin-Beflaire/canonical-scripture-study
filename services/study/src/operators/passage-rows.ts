import {isIdentifier, isSafeCount, sha256Hex} from '../read/bytes.ts';
import type {NativeSegment, SpanEvidence} from '../read/evidence.ts';
import {
  artifactFrom,
  readSlices,
  type RegisteredArtifact,
} from '../read/objects.ts';
import type {AnnotationsInput} from '../read/queries.ts';
import type {ReadSession} from '../read/session.ts';
import {ReadError, limitation, type Limitation} from '../read/states.ts';
import type {PassageAnnotation} from '../results/batch.ts';

/** Span records of a passage read: their checked evidence, the R2 wording read in few
 *  integrity-checked reads, and their textual notes. */
export interface BodyChunk {
  start: number;
  end: number;
  byte_offset: number;
  byte_length: number;
  sha256: string;
}
export interface BodyRange {
  segment_ordinal: number;
  artifact_id: string;
  byte_offset: number;
  byte_length: number;
  sha256: string;
  chunks?: BodyChunk[];
}
export interface Row {
  evidence: SpanEvidence;
  order: number;
  ranges: BodyRange[];
  artifacts: Map<string, RegisteredArtifact>;
  textFromD1: boolean;
}

export const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
export function parsed(value: unknown): unknown {
  try {
    return typeof value === 'string' ? JSON.parse(value) : undefined;
  } catch {
    return undefined;
  }
}

const isRange = (x: unknown, i: number) =>
  isObject(x) &&
  x.segment_ordinal === i &&
  isIdentifier(x.artifact_id) &&
  isSafeCount(x.byte_offset) &&
  isSafeCount(x.byte_length) &&
  x.byte_length !== 0 &&
  typeof x.sha256 === 'string' &&
  /^[0-9a-f]{64}$/.test(x.sha256);

/** The native segments and basis of a span record, checked. */
function checkedRecord(r: Record<string, unknown>): {
  segments: NativeSegment[];
  basis: Record<string, unknown>;
} {
  const segments = parsed(r.segments_json);
  const basis = parsed(r.basis_json);
  if (
    !Array.isArray(segments) ||
    !segments.length ||
    !segments.every(
      s =>
        isObject(s) &&
        isIdentifier(s.unit_id) &&
        isSafeCount(s.start) &&
        isSafeCount(s.end),
    ) ||
    !isObject(basis) ||
    !isSafeCount(r.start_order ?? r.native_order)
  )
    throw new ReadError('corrupt', 'Inconsistent verse record');
  return {segments: segments as NativeSegment[], basis};
}

/** The R2 body ranges of a span (one per segment, in order) and their selected artifacts. */
function bodyLocation(r: Record<string, unknown>, row: Row, count: number) {
  const ranges = parsed(r.body_ranges_json);
  if (
    !Array.isArray(ranges) ||
    ranges.length !== count ||
    !ranges.every(isRange)
  )
    throw new ReadError(
      'corrupt',
      'Body ranges are malformed or out of native segment order',
    );
  row.ranges = ranges as BodyRange[];
  for (const item of (parsed(r.body_artifacts_json ?? '[]') as
    Record<string, unknown>[] | undefined) ?? []) {
    const artifact = artifactFrom(item);
    row.artifacts.set(artifact.id, artifact);
  }
}

export async function toRow(r: Record<string, unknown>): Promise<Row> {
  const {segments, basis} = checkedRecord(r);
  const evidence: SpanEvidence = {
    span_id: String(r.id),
    source_revision_id: String(r.source_revision_id),
    source_name: String(r.source_name),
    attribution: String(r.source_attribution),
    kind: String(r.kind),
    label: String(r.label),
    native_order: Number(r.native_order),
    coordinate_version: String(r.coordinate_version),
    segments,
    basis,
    reading_kind: String(r.reading_kind),
    text: null,
  };
  const row: Row = {
    evidence,
    order: (r.start_order ?? r.native_order) as number,
    ranges: [],
    artifacts: new Map(),
    textFromD1: false,
  };
  if (r.content_id !== null && r.content_id !== undefined) {
    if (
      typeof r.exact_text !== 'string' ||
      (await sha256Hex(r.exact_text)) !== r.content_id
    )
      throw new ReadError('corrupt', 'Text payload does not match its digest');
    evidence.text = [r.exact_text];
    row.textFromD1 = true;
  } else if (evidence.reading_kind !== 'gap')
    bodyLocation(r, row, segments.length);
  return row;
}

type Piece = {
  row: Row;
  index: number;
  range: BodyRange;
  artifact: RegisteredArtifact;
};

/** Neighbouring ranges of one artifact, in order, grouped into reads within the page cap. */
function readGroups(pieces: Piece[], cap: number): Piece[][] {
  const groups: Piece[][] = [];
  for (const piece of pieces) {
    const group = groups.at(-1);
    const start = group?.[0].range.byte_offset ?? 0;
    const end = piece.range.byte_offset + piece.range.byte_length;
    if (
      group &&
      group[0].artifact.id === piece.artifact.id &&
      piece.range.byte_offset >= group.at(-1)!.range.byte_offset &&
      end - start <= cap &&
      piece.range.byte_offset -
        (group.at(-1)!.range.byte_offset + group.at(-1)!.range.byte_length) <=
        256
    )
      group.push(piece);
    else groups.push([piece]);
  }
  return groups;
}

/** Reads the R2 wording of many verses with few reads: neighbouring ranges of one artifact are
 *  read together (within the page cap) and each verse is checked against its own digest.
 *  Verses the allowance cannot cover stay without text and are reported as remaining. */
export async function fillBodies(
  session: ReadSession,
  rows: Row[],
  limitations: Limitation[],
): Promise<Set<Row>> {
  const pending = new Set<Row>();
  const withheld = new Set<Row>();
  const withhold = (row: Row, state: Limitation['state'], detail: string) => {
    if (withheld.has(row)) return;
    withheld.add(row);
    limitations.push(limitation(state, row.evidence.label, detail));
  };
  const pieces: Piece[] = [];
  for (const row of rows)
    row.ranges.forEach((range, index) => {
      const artifact = row.artifacts.get(range.artifact_id);
      if (!artifact)
        withhold(
          row,
          'missing_evidence',
          'The stored wording is not selected in the current release and is withheld',
        );
      else pieces.push({row, index, range, artifact});
    });
  const groups = readGroups(
    pieces.filter(piece => !withheld.has(piece.row)),
    session.budget.limits.pageBytes,
  );
  const texts = new Map<Row, (string | null | undefined)[]>();
  for (const group of groups) {
    const start = group[0].range.byte_offset;
    const end = Math.max(
      ...group.map(p => p.range.byte_offset + p.range.byte_length),
    );
    let read: (string | null)[];
    try {
      read = await readSlices(
        session,
        group[0].artifact,
        start,
        end - start,
        group.map(p => ({
          offset: p.range.byte_offset,
          length: p.range.byte_length,
          sha256: p.range.sha256,
        })),
      );
    } catch (error) {
      if (!(error instanceof ReadError)) throw error;
      // Only the verses of this read are affected; other reads and sources stay usable.
      for (const p of group) {
        if (error.state === 'budget') pending.add(p.row);
        else
          withhold(
            p.row,
            error.state,
            `${error.message}; this verse's wording is withheld`,
          );
      }
      continue;
    }
    group.forEach((p, i) => {
      const list =
        texts.get(p.row) ?? new Array(p.row.ranges.length).fill(undefined);
      list[p.index] = read[i];
      texts.set(p.row, list);
    });
  }
  for (const row of rows) {
    if (!row.ranges.length || pending.has(row)) continue;
    const list = withheld.has(row) ? null : wholeText(row, texts.get(row));
    if (!list)
      withhold(
        row,
        'corrupt',
        'Stored wording failed its check and is withheld',
      );
    row.evidence.text = list;
  }
  return pending;
}

/** A verse's wording when every range was read and checked; otherwise null. */
function wholeText(
  row: Row,
  list: (string | null | undefined)[] | undefined,
): string[] | null {
  return list?.length === row.ranges.length &&
    list.every(t => typeof t === 'string')
    ? (list as string[])
    : null;
}

export async function annotationsFor(
  session: ReadSession,
  rows: Row[],
  mapped = false,
): Promise<Map<string, PassageAnnotation[]> | null> {
  const ids = rows.map(r => r.evidence.span_id);
  const out = new Map<string, PassageAnnotation[]>();
  for (let i = 0; i < ids.length; i += 20) {
    const chunk = ids.slice(i, i + 20);
    let after: [string, string] | null = null;
    for (;;) {
      const input: AnnotationsInput = {span_ids: chunk, after};
      const result = mapped
        ? await session.queryIfAvailable('mapped_annotations', input)
        : await session.queryIfAvailable('annotations', input);
      if (result === null) return null;
      const {rows: found, more} = result;
      for (const a of found) {
        const details = parsed(a.details_json);
        const mappedId = String(mapped ? a.mapped_span_id : a.span_id);
        const list = out.get(mappedId) ?? [];
        list.push({
          kind: String(a.kind),
          provider: String(a.provider),
          details: isObject(details) ? details : {},
          ...(mapped && a.span_id !== a.mapped_span_id
            ? {native_span_id: String(a.span_id)}
            : {}),
        });
        out.set(mappedId, list);
      }
      if (!more || !found.length) break;
      after = [
        String(mapped ? found.at(-1)!.mapped_span_id : found.at(-1)!.span_id),
        String(found.at(-1)!.id),
      ];
    }
  }
  return out;
}
