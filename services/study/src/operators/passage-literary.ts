import {isSafeCount, utf8Length} from '../read/bytes.ts';
import type {NativeSegment} from '../read/evidence.ts';
import {
  readVerifiedRange,
  readSlices,
  type RegisteredArtifact,
} from '../read/objects.ts';
import type {ReaderMappingInput} from '../read/queries.ts';
import type {ReadSession} from '../read/session.ts';
import {ReadError, limitation, type Limitation} from '../read/states.ts';
import {
  assembleBatch,
  type Batch,
  type EvidenceItem,
} from '../results/batch.ts';
import {encodeContinuation} from '../results/continuation.ts';
import {
  isObject,
  toRow,
  type BodyChunk,
  type BodyRange,
  type Row,
} from './passage-rows.ts';
import {
  batchEnd,
  deliveredScope,
  type PassageWorkload,
} from './passage-scope.ts';

/** Literary-unit cursor: source, unit span, part (-1 before the unit) and offset in the part. */
export type LiteraryCursor = [string, string, number, number];

/** What every literary batch carries besides the unit itself. */
export interface LiteraryContext {
  w: PassageWorkload;
  references: ReaderMappingInput['references'];
  numberingNotes: string[];
  notes: Limitation[];
  guidanceVersion: string;
  rules: readonly string[] | null;
}

/** The unit being read: its source and span, the part and the offset within it. */
interface UnitAt {
  source: string;
  unitId: string;
  part: number;
  within: number;
  more: boolean;
}

/** Reading goes on with the reader mappings from their start. */
const readerStart = () => ({
  op: 'reader',
  pos: [-1, '', -1, -1, '', ''],
  key: null,
});

/** A literary unit's part wording held in D1: the part's characters of the whole text. */
function d1PartText(row: Row, part: number): string {
  const chars = Array.from(row.evidence.text![0]);
  const lengths = row.evidence.segments.map(s => s.end - s.start);
  if (lengths.reduce((a, b) => a + b, 0) !== chars.length)
    throw new ReadError(
      'corrupt',
      'Literary-unit text does not match its ordered segments',
    );
  const offset = lengths.slice(0, part).reduce((a, b) => a + b, 0);
  return chars.slice(offset, offset + lengths[part]).join('');
}

/** The chunks of one part's range must cover the part contiguously, in byte and scalar order. */
function checkChunks(range: BodyRange, segment: NativeSegment): BodyChunk[] {
  const chunks: unknown = range.chunks;
  if (!Array.isArray(chunks) || !chunks.length)
    throw new ReadError('corrupt', 'Literary-unit chunks are malformed');
  let bytePos = range.byte_offset,
    scalarPos = 0;
  for (const chunk of chunks as BodyChunk[]) {
    if (!chunkFollows(chunk, scalarPos, bytePos))
      throw new ReadError('corrupt', 'Literary-unit chunks are inconsistent');
    scalarPos = chunk.end;
    bytePos += chunk.byte_length;
  }
  if (
    scalarPos !== segment.end - segment.start ||
    bytePos !== range.byte_offset + range.byte_length
  )
    throw new ReadError(
      'corrupt',
      'Literary-unit chunks do not cover the segment',
    );
  return chunks as BodyChunk[];
}

function chunkFollows(chunk: unknown, scalarPos: number, bytePos: number) {
  return (
    isObject(chunk) &&
    isSafeCount(chunk.start) &&
    isSafeCount(chunk.end) &&
    chunk.start === scalarPos &&
    chunk.end > chunk.start &&
    chunk.byte_offset === bytePos &&
    isSafeCount(chunk.byte_length) &&
    chunk.byte_length > 0 &&
    typeof chunk.sha256 === 'string' &&
    /^[0-9a-f]{64}$/.test(chunk.sha256)
  );
}

/** The chunks from the one holding `within`, as many as fit one read within the allowance. */
function selectChunks(
  session: ReadSession,
  chunks: BodyChunk[],
  within: number,
): BodyChunk[] {
  const first = chunks.findIndex(c => c.start <= within && within < c.end);
  if (first < 0)
    throw new ReadError(
      'invalid_request',
      'Literary-unit offset is outside the segment',
    );
  const selected: BodyChunk[] = [];
  const offset = chunks[first].byte_offset;
  const cap = Math.min(session.budget.limits.pageBytes, 8192);
  for (const chunk of chunks.slice(first)) {
    const length = chunk.byte_offset + chunk.byte_length - offset;
    if (length > cap || !session.budget.canRead(length, 'page')) break;
    selected.push(chunk);
  }
  if (!selected.length)
    throw new ReadError(
      'budget',
      'Literary-unit chunks cannot fit the read allowance',
    );
  return selected;
}

/** A chunked part's wording from `within`, read in one R2 read and checked per chunk. */
async function chunkedText(
  session: ReadSession,
  artifact: RegisteredArtifact,
  range: BodyRange,
  segment: NativeSegment,
  within: number,
): Promise<{text: string; start: number}> {
  const selected = selectChunks(session, checkChunks(range, segment), within);
  const offset = selected[0].byte_offset;
  const last = selected.at(-1)!;
  const texts = await readSlices(
    session,
    artifact,
    offset,
    last.byte_offset + last.byte_length - offset,
    selected.map(c => ({
      offset: c.byte_offset,
      length: c.byte_length,
      sha256: c.sha256,
    })),
  );
  if (
    texts.some(
      (value, i) =>
        value === null ||
        Array.from(value).length !== selected[i].end - selected[i].start,
    )
  )
    throw new ReadError(
      'corrupt',
      'Literary-unit chunk failed its integrity check',
    );
  return {text: texts.join(''), start: selected[0].start};
}

/** The wording of one part from `within` on (or null for a unit without wording), with the
 *  part offset it starts at. */
async function partText(
  session: ReadSession,
  row: Row,
  part: number,
  within: number,
): Promise<{text: string | null; start: number}> {
  if (row.textFromD1) return {text: d1PartText(row, part), start: 0};
  if (!row.ranges.length) return {text: null, start: 0};
  const range = row.ranges[part];
  const artifact = row.artifacts.get(range.artifact_id);
  if (!artifact)
    throw new ReadError(
      'missing_evidence',
      'The stored wording is not selected in the current release',
    );
  const segment = row.evidence.segments[part];
  if (range.chunks !== undefined)
    return chunkedText(session, artifact, range, segment, within);
  const text = await readVerifiedRange(session, artifact, {
    offset: range.byte_offset,
    length: range.byte_length,
    sha256: range.sha256,
  });
  return {text, start: 0};
}

/** The end offset of the longest wording from `within` whose JSON fits the batch, leaving room
 *  for the envelope. */
function fittingEnd(
  session: ReadSession,
  chars: string[],
  within: number,
  start: number,
): number {
  // Bound the encoded JSON wording, including escaping, leaving room for the envelope.
  const textBudget = Math.max(
    1,
    Math.min(
      8192,
      session.budget.limits.resultBytes -
        session.budget.usage().resultBytes -
        2048,
    ),
  );
  let low = within,
    high = start + chars.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const slice = chars.slice(within - start, mid - start).join('');
    if (utf8Length(JSON.stringify(slice)) <= textBudget) low = mid;
    else high = mid - 1;
  }
  if (low === within)
    throw new ReadError(
      'exceeds_limits',
      'One literary-unit character does not fit a result batch',
    );
  return low;
}

/** The selected unit's record, checked against the cursor. */
async function unitRow(session: ReadSession, at: UnitAt): Promise<Row> {
  const found = await session.queryIfAvailable('spans', {ids: [at.unitId]});
  if (found === null)
    throw new ReadError(
      'budget',
      'Literary-unit text could not be read within this request',
    );
  if (!found.rows.length)
    throw new ReadError(
      'missing_evidence',
      'The literary unit is not selected in the current release',
    );
  const row = await toRow(found.rows[0]);
  if (
    row.evidence.kind !== 'literary_unit' ||
    row.evidence.source_revision_id !== at.source ||
    at.part >= row.evidence.segments.length
  )
    throw new ReadError(
      'invalid_request',
      'The literary-unit continuation is outside the selected unit',
    );
  return row;
}

/** The opening fields of a literary batch: it consulted the unit's source. */
const unitHeader = (
  session: ReadSession,
  ctx: LiteraryContext,
  at: UnitAt,
) => ({
  release_id: session.release.id,
  mode: ctx.w.mode,
  depth: ctx.w.depth,
  delivered_scope: deliveredScope(ctx.w, ctx.numberingNotes, [at.source]),
});

/** One piece of the unit's part from `within`: as much wording as fits the batch. */
async function unitPiece(
  session: ReadSession,
  row: Row,
  at: UnitAt,
): Promise<Row> {
  const segment = row.evidence.segments[at.part];
  const piece: Row = {
    ...row,
    evidence: {...row.evidence, segments: [segment], text: null},
    ranges: [],
  };
  const {text, start} = await partText(session, row, at.part, at.within);
  if (text === null) return piece;
  const chars = Array.from(text);
  if (
    (row.textFromD1 || !row.ranges[at.part]?.chunks) &&
    chars.length !== segment.end - segment.start
  )
    throw new ReadError(
      'corrupt',
      'Literary-unit text does not match its native segment',
    );
  if (at.within < start || at.within >= start + chars.length)
    throw new ReadError(
      'invalid_request',
      'Literary-unit offset is outside the segment',
    );
  const end = fittingEnd(session, chars, at.within, start);
  piece.evidence.text = [chars.slice(at.within - start, end - start).join('')];
  piece.evidence.segments = [
    {...segment, start: segment.start + at.within, end: segment.start + end},
  ];
  return piece;
}

/** The batch of one unit piece, continuing within the unit, with the next unit, or with the
 *  reader mappings once the last unit is complete. */
async function pieceBatch(
  session: ReadSession,
  ctx: LiteraryContext,
  at: UnitAt,
): Promise<Batch> {
  const row = await unitRow(session, at);
  const piece = await unitPiece(session, row, at);
  const segment = row.evidence.segments[at.part];
  const item: EvidenceItem = {
    kind: 'source_text',
    span: piece.evidence,
    role: 'context',
    literary_part: at.part + 1,
  };
  const {batch, deferred} = assembleBatch(
    {
      ...unitHeader(session, ctx, at),
      context_scope: {
        literary_unit: {
          source_revision_id: at.source,
          span_id: at.unitId,
          basis: row.evidence.basis,
          part: at.part + 1,
          parts: row.evidence.segments.length,
        },
      },
      evidence: [item],
      ...batchEnd([...ctx.notes], ctx.guidanceVersion, ctx.rules),
    },
    session.budget,
  );
  if (deferred.length)
    throw new ReadError(
      'exceeds_limits',
      'One literary-unit segment does not fit a result batch',
    );
  const nextOffset = piece.evidence.segments[0].end - segment.start;
  const segmentComplete = nextOffset === segment.end - segment.start;
  const lastPart =
    segmentComplete && at.part + 1 === row.evidence.segments.length;
  const next: LiteraryCursor = lastPart
    ? [at.source, at.unitId, -1, 0]
    : segmentComplete
      ? [at.source, at.unitId, at.part + 1, 0]
      : [at.source, at.unitId, at.part, nextOffset];
  batch.continuation = await encodeContinuation(
    ctx.w,
    lastPart && !at.more
      ? readerStart()
      : {op: 'literary', pos: next, key: null},
  );
  batch.remaining = {
    passage: 'continues',
    literary_unit: lastPart ? 'complete' : 'continues',
  };
  return batch;
}

/** A unit whose wording cannot be given is reported, and reading goes on after it. */
async function withheldBatch(
  session: ReadSession,
  ctx: LiteraryContext,
  at: UnitAt,
  error: ReadError,
): Promise<Batch> {
  const {batch} = assembleBatch(
    {
      ...unitHeader(session, ctx, at),
      context_scope: {},
      evidence: [],
      ...batchEnd(
        [
          ...ctx.notes,
          limitation(
            error.state,
            at.unitId,
            `${error.message}; literary-unit context is withheld`,
          ),
        ],
        ctx.guidanceVersion,
        ctx.rules,
      ),
      remaining: {passage: 'continues'},
    },
    session.budget,
  );
  batch.continuation = await encodeContinuation(
    ctx.w,
    at.more
      ? {op: 'literary', pos: [at.source, at.unitId, -1, 0], key: null}
      : readerStart(),
  );
  return batch;
}

/** The next piece of the literary units around the requested verses, or null when no further
 *  unit matches (then the reader mappings follow in the same batch). */
export async function literaryBatch(
  session: ReadSession,
  ctx: LiteraryContext,
  cursor: LiteraryCursor,
): Promise<Batch | null> {
  const context = await session.queryIfAvailable('literary_contexts', {
    references: ctx.references,
    scheme: 'nrsva/1',
    sources: ctx.w.sources,
    after: [cursor[0], cursor[1]],
    include_current: cursor[2] >= 0,
  });
  if (context === null)
    throw new ReadError(
      'budget',
      'Literary-unit lookup could not be read within this request',
    );
  if (!context.rows.length) return null;
  const unit = context.rows[0];
  const unitId = String(unit.span_id),
    source = String(unit.source_revision_id);
  const same = cursor[2] >= 0 && cursor[0] === source && cursor[1] === unitId;
  const at: UnitAt = {
    source,
    unitId,
    part: same ? cursor[2] : 0,
    within: same ? cursor[3] : 0,
    more: context.more,
  };
  try {
    return await pieceBatch(session, ctx, at);
  } catch (error) {
    if (
      !(error instanceof ReadError) ||
      !['corrupt', 'missing_evidence', 'exceeds_limits'].includes(error.state)
    )
      throw error;
    return withheldBatch(session, ctx, at, error);
  }
}
