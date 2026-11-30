import {isObject, readSpanRow, type SpanEvidence} from './evidence.ts';
import type {SearchHit} from './search.ts';
import type {ReadSession} from './session.ts';
import {ReadError} from './states.ts';

export const EDITION_COORDINATES = 'lxx-editions-unicode/1';

type Row = Record<string, unknown>;

interface EditionPage {
  rows: Map<string, Row>;
  spans: Map<string, {span: SpanEvidence; edition: Row}>;
}

/** Resolve one postings page's metadata together, then read bodies only as hits are delivered. */
export async function loadEditionPage(
  session: ReadSession,
  ids: string[],
): Promise<EditionPage | null> {
  const spans = new Map<string, {span: SpanEvidence; edition: Row}>();
  if (!ids.length) return {rows: new Map(), spans};
  const selected = await session.queryIfAvailable('edition_spans', {ids});
  if (selected === null) return null;
  if (selected.more)
    throw new ReadError(
      'exceeds_limits',
      'Edition postings page exceeds the span query allowance',
    );
  return {
    rows: new Map(selected.rows.map(row => [String(row.id), row])),
    spans,
  };
}

function editionDetails(row: Row, span: SpanEvidence): Row {
  let detail: {editions?: unknown[]};
  try {
    detail = JSON.parse(String(row.edition_details_json));
  } catch {
    throw new ReadError('corrupt', 'Unreadable edition evidence');
  }
  const index = span.basis.edition_index;
  const edition =
    typeof index === 'number' && Array.isArray(detail?.editions)
      ? detail.editions[index]
      : undefined;
  if (!isObject(edition))
    throw new ReadError('corrupt', 'Edition span lacks attributed evidence');
  return edition as Row;
}

async function editionSpan(
  session: ReadSession,
  id: string,
  page: EditionPage,
): Promise<{span: SpanEvidence; edition: Row} | null> {
  const cached = page.spans.get(id);
  if (cached) return cached;
  const row = page.rows.get(id);
  if (!row)
    throw new ReadError(
      'missing_evidence',
      'Edition occurrence has no selected span',
    );
  const span = await readSpanRow(session, id, row);
  if (!span) return null;
  const value = {span, edition: editionDetails(row, span)};
  page.spans.set(id, value);
  return value;
}

function exactEditionForm(hit: SearchHit, span: SpanEvidence) {
  const [target] = hit.native_reference.segments;
  const [owner] = span.segments;
  const text = span.text?.[0];
  if (
    span.source_revision_id !== hit.source_revision_id ||
    !owner ||
    !target ||
    target.unit_id !== owner.unit_id ||
    target.start < owner.start ||
    target.end > owner.end ||
    !text
  )
    throw new ReadError(
      'corrupt',
      'Edition occurrence differs from its native span',
    );
  const start = target.start - owner.start;
  const end = target.end - owner.start;
  const points = Array.from(text);
  const form = points.slice(start, end).join('');
  if (!form || (hit.form && hit.form !== form))
    throw new ReadError('corrupt', 'Edition occurrence lacks matching wording');
  return {
    form,
    start,
    end,
    ordinal: points.slice(0, start).filter(c => c === ' ').length,
  };
}

function wordProof(edition: Row, start: number, ordinal: number): Row {
  const words = edition.words as Row[] | undefined;
  const word = words?.find(item => item.start === start);
  const {word_id, evidence, manuscripts, subverse} = word ?? {};
  if (word_id && evidence) return {word_id, evidence, manuscripts, subverse};

  const firstNode = edition.first_word_node;
  if (typeof firstNode !== 'number' || typeof edition.stream_key !== 'string')
    throw new ReadError('corrupt', 'Edition occurrence lacks word evidence');
  const node = firstNode + ordinal;
  return {
    word_id: word_id ?? `${edition.stream_key}:${node}`,
    evidence: `tf/1935/word.tf#node-${node}`,
    manuscripts,
    subverse,
  };
}

function kaigeLabels(edition: Row, start: number, end: number): unknown {
  if (edition.kaige) return edition.kaige;
  const ranges = edition.kaige_ranges as
    {start: number; end: number; labels: unknown}[] | undefined;
  return ranges?.find(range => range.start <= start && range.end >= end)
    ?.labels;
}

export async function resolveEditionHit(
  session: ReadSession,
  hit: SearchHit,
  page: EditionPage,
): Promise<SearchHit | null> {
  const found = await editionSpan(session, hit.span_id, page);
  if (!found) return null;
  const {span, edition} = found;
  const {form, start, end, ordinal} = exactEditionForm(hit, span);
  const {stream_key, native_ref, revision, citation, coverage, recension} =
    edition;
  // The hit carries the evidence for this word rather than the entire verse's note.
  const {word_id, evidence, manuscripts, subverse} = wordProof(
    edition,
    start,
    ordinal,
  );
  const labels = kaigeLabels(edition, start, end);
  return {
    ...hit,
    form,
    edition: {
      edition: edition.edition,
      stream_key,
      native_ref,
      revision,
      citation,
      coverage,
      ...(recension ? {recension} : {}),
      word_id,
      evidence,
      ...(manuscripts ? {manuscripts} : {}),
      ...(subverse ? {subverse} : {}),
      ...(labels ? {kaige: labels} : {}),
    },
  };
}
