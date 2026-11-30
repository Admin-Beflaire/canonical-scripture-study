import {isObject, readSpans, type SpanEvidence} from './evidence.ts';
import type {SearchHit} from './search.ts';
import type {ReadSession} from './session.ts';
import {ReadError} from './states.ts';

export const EDITION_COORDINATES = 'lxx-editions-unicode/1';

export async function resolveEditionHit(
  session: ReadSession,
  hit: SearchHit,
  cache: Map<string, SpanEvidence>,
): Promise<SearchHit | null> {
  let span = cache.get(hit.span_id);
  if (!span) {
    const read = await readSpans(session, [hit.span_id]);
    if (read.remaining.length) return null;
    [span] = read.spans;
    if (!span) {
      const first = read.limitations[0];
      throw new ReadError(
        first?.state ?? 'corrupt',
        first?.detail ?? 'Edition occurrence has no selected span',
      );
    }
    cache.set(hit.span_id, span);
  }
  const [target] = hit.native_reference.segments;
  const [owner] = span.segments;
  const edition = span.basis.edition;
  const words = span.basis.word_evidence;
  if (
    span.source_revision_id !== hit.source_revision_id ||
    !owner ||
    !target ||
    target.unit_id !== owner.unit_id ||
    target.start < owner.start ||
    target.end > owner.end ||
    !isObject(edition) ||
    !isObject(words) ||
    !span.text?.[0]
  )
    throw new ReadError(
      'corrupt',
      'Edition occurrence differs from its native span',
    );
  const exact = Array.from(span.text[0])
    .slice(target.start - owner.start, target.end - owner.start)
    .join('');
  const evidence = (words as Record<string, unknown>)[String(target.start)];
  if (!exact || (hit.form && hit.form !== exact) || !isObject(evidence))
    throw new ReadError(
      'corrupt',
      'Edition occurrence lacks matching wording or evidence',
    );
  return {
    ...hit,
    form: exact,
    edition: {
      ...(edition as Record<string, unknown>),
      ...(evidence as Record<string, unknown>),
    },
  };
}
