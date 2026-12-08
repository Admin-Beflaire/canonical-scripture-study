import {utf8Length} from '../read/bytes.ts';
import type {SearchedScope} from '../read/search.ts';
import type {ReadSession} from '../read/session.ts';
import {limitation, type Limitation} from '../read/states.ts';

/** One attributed piece of evidence. Equal wording from different sources stays separate. */
export type Evidence = {kind: string} & Record<string, unknown>;

/** The Study batch envelope (Study To-Be §5). Batch completion is not retrieval exhaustion,
 *  and neither is delivery of the study; `remaining` and `continuation` say what is left. */
export interface Batch {
  scope_bases: Record<string, string>;
  mode: string;
  depth: string;
  delivered_scope: unknown;
  context_scope: unknown;
  evidence: Evidence[];
  citations: unknown[];
  searched_scope: SearchedScope[];
  coverage: {
    source_revision_id: string;
    capability: string;
    extent?: string;
    language?: string;
    state: string;
    limitation: string | null;
  }[];
  limitations: Limitation[];
  remaining: unknown;
  continuation: string | null;
  guidance_version: string;
}

/** One deliverable piece of an item: the field it extends and, if it quotes a source, its
 *  native reference. */
export interface Part {
  field: string;
  value: unknown;
  citation?: unknown;
}

/** Room kept for everything in a batch except evidence. */
export const ENVELOPE_RESERVE = 4096;

const size = (value: unknown) => utf8Length(JSON.stringify(value) ?? '');

/** Collects one bounded batch. An item too large for the room left is delivered part by
 *  part, and the caller continues from the first part not delivered. */
export class BatchBuilder {
  readonly evidence: Evidence[] = [];
  readonly limitations: Limitation[] = [];
  readonly coverage: Batch['coverage'] = [];
  readonly #citations = new Map<string, unknown>();
  readonly #session: ReadSession;

  constructor(session: ReadSession, notes: Limitation[] = []) {
    this.#session = session;
    this.limitations.push(...notes);
    session.budget.spendResult(ENVELOPE_RESERVE);
  }

  limit(...found: Limitation[]) {
    for (const item of found)
      if (
        this.limitations.length < 20 &&
        !this.limitations.some(
          l => l.scope === item.scope && l.detail === item.detail,
        )
      )
        this.limitations.push(item);
  }

  /** The exact reference an item delivered whole quotes. */
  cite(reference: unknown) {
    this.#citations.set(JSON.stringify(reference), reference);
  }

  /** Fills `item` with as many parts from `skip` as the batch has room for. */
  #fill(item: Record<string, unknown>, parts: Part[], skip: number) {
    let used = size(item);
    let next = skip;
    for (; next < parts.length; next++) {
      const {field, value, citation} = parts[next];
      const bytes = size(value) + (citation ? size(citation) : 0);
      // A batch always makes progress: its first item takes at least one part.
      const first = next === skip && !this.evidence.length;
      if (!first && !this.#session.budget.canReturn(used + bytes)) break;
      used += bytes;
      item[field] = [...((item[field] as unknown[]) ?? []), value];
      if (citation) this.cite(citation);
    }
    return {used, next};
  }

  /** Adds `head` with its parts from `skip`. Returns null when all were delivered, or the
   *  index of the first part left. */
  add(head: Evidence, parts: Part[], skip = 0): number | null {
    // Resumed past the end of a row that has since shrunk: nothing is left of it.
    if (parts.length && skip >= parts.length) return null;
    const budget = this.#session.budget;
    const item: Evidence = {...head};
    const {used, next} = this.#fill(item, parts, skip);
    const full = parts.length
      ? next === skip
      : this.evidence.length > 0 && !budget.canReturn(used);
    if (full) return skip;
    const complete = next >= parts.length;
    if (skip || !complete)
      item.delivery_part = {from: skip, to: next, total: parts.length};
    const room = budget.limits.resultBytes - budget.usage().resultBytes;
    budget.spendResult(Math.min(used, room));
    this.evidence.push(item);
    return complete ? null : next;
  }

  finish(
    base: {mode: string; depth: string},
    end: {
      delivered: unknown;
      context?: unknown;
      searched?: SearchedScope[];
      continuation: string | null;
      guidance: string;
    },
  ): Batch {
    if (end.continuation)
      this.limit(
        limitation(
          'budget',
          'evidence',
          'More evidence continues in the next batch',
        ),
      );
    return {
      scope_bases: this.#session.scopeBases(),
      mode: base.mode,
      depth: base.depth,
      delivered_scope: end.delivered,
      context_scope: end.context ?? null,
      evidence: this.evidence,
      citations: [...this.#citations.values()],
      searched_scope: end.searched ?? [],
      coverage: this.coverage,
      limitations: this.limitations,
      remaining: end.continuation ? {more: true} : null,
      continuation: end.continuation,
      guidance_version: end.guidance,
    };
  }
}

/** Splits long wording into ordered parts of a bounded size. */
export function textParts(
  field: string,
  text: string,
  citation?: unknown,
): Part[] {
  const chars = Array.from(text);
  const parts: Part[] = [];
  for (let at = 0; at === 0 || at < chars.length; at += 2000)
    parts.push({
      field,
      value: chars.slice(at, at + 2000).join(''),
      ...(citation ? {citation} : {}),
    });
  return parts;
}
