import type {StudyReadEnvironment} from './read/bindings.ts';
import {RequestBudget, limitsFor, type BudgetUsage} from './read/budget.ts';
import type {SearchAdapter} from './read/search.ts';
import {ReadSession} from './read/session.ts';
import {ReadError, limitation, type Limitation} from './read/states.ts';
import {GUIDANCE_VERSION} from './guidance.ts';
import {aidBatch, nameTag, AID_LOOKUPS} from './operators/aids.ts';
import {packageBatch, statementBatch} from './operators/library.ts';
import {passageBatch} from './operators/passage.ts';
import {
  wordBatch,
  EVIDENCE_FOCUS,
  type EvidenceFocus,
} from './operators/words.ts';

export const MODES = [
  'translation',
  'passage',
  'exegesis',
  'comparison',
  'word_analysis',
  'word_study',
  'theme',
  'inspect_source',
  'conclusion_check',
] as const;
export type Mode = (typeof MODES)[number];
export const DEPTHS = ['focused', 'standard', 'comprehensive'] as const;

export interface SearchLead {
  lookup: string;
  key: string;
}
/** The `study` tool input (Study To-Be §2). */
export interface StudyRequest {
  mode: Mode;
  question?: string;
  depth?: string;
  language?: string;
  references?: string[];
  search_leads?: SearchLead[];
  sources?: string[];
  requested_result?: string;
  interactive?: boolean;
  continuation?: string;
  focus?: EvidenceFocus;
}

function checkRequest(request: StudyRequest) {
  if (!request || typeof request !== 'object')
    throw new ReadError('invalid_request', 'Missing study request');
  if (!MODES.includes(request.mode))
    throw new ReadError(
      'invalid_request',
      `Unknown mode; use one of ${MODES.join(', ')}`,
    );
  if (
    request.depth !== undefined &&
    !DEPTHS.includes(request.depth as (typeof DEPTHS)[number])
  )
    throw new ReadError(
      'invalid_request',
      `Unknown depth; use ${DEPTHS.join(', ')}`,
    );
  if (request.focus !== undefined && !EVIDENCE_FOCUS.includes(request.focus))
    throw new ReadError(
      'invalid_request',
      `Unknown focus; use ${EVIDENCE_FOCUS.join(', ')}`,
    );
}

/** Error batch: the request could not be served. The state says why (never an empty success). */
export function failure(
  error: ReadError,
  request: StudyRequest,
): Record<string, unknown> {
  return {
    mode: request?.mode ?? null,
    evidence: [],
    limitations: [limitation(error.state, 'request', error.message)],
    continuation: null,
    guidance_version: GUIDANCE_VERSION,
  };
}

/** What a request asks to read: passage references, or else a search lead. */
interface Asked {
  references: string[];
  leads: SearchLead[];
}

function asked(request: StudyRequest): Asked {
  const references =
    request.references?.filter(r => typeof r === 'string' && r.trim()) ?? [];
  const leads = request.search_leads ?? [];
  if (
    request.mode !== 'conclusion_check' &&
    !references.length &&
    !leads.length
  )
    throw new ReadError(
      'invalid_request',
      'Give references (for passages) or search_leads (for words); for example references ["Gen 1:1-2:3"] or search_leads [{"lookup":"lemma","key":"H7225"}]',
    );
  return {references, leads};
}

const baseOf = (request: StudyRequest) => ({
  mode: request.mode,
  depth: request.depth ?? 'standard',
  language: request.language ?? 'en',
});

/** What a lead cannot reach yet, stated rather than returned as an empty result. */
function leadNotes(mode: Mode): Limitation[] {
  return mode === 'theme'
    ? [
        limitation(
          'unsupported_capability',
          'discovery',
          'Search covers the original-language word indexes. Commentary and background have no search index; read them by reference. Recorded quotations, allusions and parallels come with a passage read.',
        ),
      ]
    : [];
}

/** The tag of a name study: a word study of a complete name tag returns its identity
 *  entries and the occurrences of that tag together. */
function nameStudy(request: StudyRequest, lead: SearchLead) {
  const studied = ['word_study', 'word_analysis'].includes(request.mode);
  return lead.lookup === 'proper_name' && studied && !request.sources
    ? nameTag(String(lead.key))
    : null;
}

function searchLead(
  session: ReadSession,
  request: StudyRequest,
  leads: SearchLead[],
  adapter: SearchAdapter | undefined,
) {
  if (leads.length > 1)
    throw new ReadError('invalid_request', 'Give one search lead per call');
  const lead = leads[0];
  if (!lead || typeof lead !== 'object')
    throw new ReadError('invalid_request', 'A search lead is {lookup, key}');
  const continuation = request.continuation ?? null;
  const notes = continuation ? [] : leadNotes(request.mode);
  const workload = {
    ...baseOf(request),
    lookup: lead.lookup,
    key: lead.key,
    sources: request.sources ? [...new Set(request.sources)].sort() : null,
  };
  const rest = [continuation, GUIDANCE_VERSION, notes] as const;
  if (lead.lookup === 'package')
    return packageBatch(session, workload, ...rest);
  const tag = nameStudy(request, lead);
  if (tag)
    return wordBatch(
      session,
      {...workload, key: tag, focus: request.focus},
      ...rest,
      adapter,
    );
  if ((AID_LOOKUPS as readonly string[]).includes(lead.lookup))
    return aidBatch(session, workload, ...rest);
  return wordBatch(
    session,
    {...workload, focus: request.focus},
    ...rest,
    adapter,
  );
}

/** Reads the passages, or else follows the one search lead. */
async function route(
  session: ReadSession,
  request: StudyRequest,
  {references, leads}: Asked,
  adapter: SearchAdapter | undefined,
) {
  if (request.mode === 'conclusion_check')
    return statementBatch(session, baseOf(request), GUIDANCE_VERSION);
  if (!references.length) return searchLead(session, request, leads, adapter);
  const continuation = request.continuation ?? null;
  // Only on the first batch, so a continued study does not repeat the note.
  const notes =
    leads.length && !continuation
      ? [
          limitation(
            'invalid_request',
            'search_leads',
            'Search leads are not run together with references; call study again with the leads alone',
          ),
        ]
      : [];
  return passageBatch(
    session,
    {
      ...baseOf(request),
      references,
      sources: request.sources ?? null,
      context: request.mode !== 'inspect_source' && request.depth !== 'focused',
    },
    continuation,
    GUIDANCE_VERSION,
    notes,
  );
}

/** Routes one study request to its operator and returns one bounded batch on one active
 *  basis: a scope that changes while it is read causes one retry, then a stated failure. The
 *  coordinator routes reads; it never produces an interpretation. */
export async function study(
  env: StudyReadEnvironment,
  request: StudyRequest,
  reportUsage?: (usage: BudgetUsage) => void,
  adapter?: SearchAdapter,
): Promise<object> {
  let budget: RequestBudget | undefined;
  try {
    checkRequest(request);
    const wanted = asked(request);
    budget = new RequestBudget(limitsFor(env));
    for (let attempt = 0; attempt < 2; attempt++) {
      budget.restart();
      const session = new ReadSession(env, budget);
      const batch = await route(session, request, wanted, adapter);
      if (await session.coherent()) return batch;
    }
    throw new ReadError(
      'temporary_failure',
      'The data changed while it was read; call study again',
    );
  } catch (error) {
    if (error instanceof ReadError) return failure(error, request);
    throw error;
  } finally {
    if (budget) reportUsage?.(budget.usage());
  }
}
