import {isObject, readSpans, type SpanEvidence} from './evidence.ts';
import type {SearchHit} from './search.ts';
import type {ReadSession} from './session.ts';
import {ReadError} from './states.ts';

export const EDITION_COORDINATES = 'lxx-editions-unicode/1';

async function editionSpan(
  session: ReadSession,
  id: string,
  cache: Map<string, SpanEvidence>,
): Promise<SpanEvidence | null> {
  const cached = cache.get(id);
  if (cached) return cached;
  const read = await readSpans(session, [id]);
  if (read.remaining.length) return null;
  const [span] = read.spans;
  if (!span) {
    const first = read.limitations[0];
    throw new ReadError(
      first?.state ?? 'corrupt',
      first?.detail ?? 'Edition occurrence has no selected span',
    );
  }
  cache.set(id, span);
  return span;
}

function exactEditionForm(hit: SearchHit, span: SpanEvidence): string {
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
  const exact = Array.from(text)
    .slice(target.start - owner.start, target.end - owner.start)
    .join('');
  if (!exact || (hit.form && hit.form !== exact))
    throw new ReadError('corrupt', 'Edition occurrence lacks matching wording');
  return exact;
}

function editionEvidence(
  hit: SearchHit,
  span: SpanEvidence,
): Record<string, unknown> {
  const edition = span.basis.edition;
  const words = span.basis.word_evidence;
  if (!isObject(edition) || !isObject(words))
    throw new ReadError('corrupt', 'Edition span lacks attributed evidence');
  const evidence = (words as Record<string, unknown>)[
    String(hit.native_reference.segments[0].start)
  ];
  if (!isObject(evidence))
    throw new ReadError('corrupt', 'Edition occurrence lacks word evidence');
  return {
    ...(edition as Record<string, unknown>),
    ...(evidence as Record<string, unknown>),
  };
}

export async function resolveEditionHit(
  session: ReadSession,
  hit: SearchHit,
  cache: Map<string, SpanEvidence>,
): Promise<SearchHit | null> {
  const span = await editionSpan(session, hit.span_id, cache);
  if (!span) return null;
  return {
    ...hit,
    form: exactEditionForm(hit, span),
    edition: editionEvidence(hit, span),
  };
}
