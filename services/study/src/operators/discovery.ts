import {isIdentifier} from '../read/bytes.ts';
import {parseJson, PLAIN} from '../read/formats.ts';
import {EXACT_KEY} from '../read/queries.ts';
import {locator, readText} from '../read/ranges.ts';
import {activeScopes, bound, type Scope} from '../read/scopes.ts';
import type {ReadSession, Row} from '../read/session.ts';
import {
  interrupted,
  limitation,
  ReadError,
  withholding,
} from '../read/states.ts';
import {BatchBuilder, textParts} from '../results/batch.ts';
import {
  continueAt,
  positionCheck,
  resumedPosition,
} from '../results/continuation.ts';

export const DISCOVERY_LOOKUPS = ['commentary', 'background'] as const;
const METHOD = 'source-entry-keys/1';

interface Workload {
  mode: string;
  depth: string;
  language: string;
  lookup: string;
  key: string;
  sources: string[] | null;
}
interface Namespace {
  scope: Scope;
  language: string;
}
type Cursor = {s: string; l: string; o: number; k: number};
const natural = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;
const check = positionCheck({
  s: isIdentifier,
  l: isIdentifier,
  o: natural,
  k: natural,
});
const start = ({scope, language}: Namespace): Cursor => ({
  s: scope.id,
  l: language,
  o: 0,
  k: 0,
});

async function namespaces(
  session: ReadSession,
  w: Workload,
  builder: BatchBuilder,
) {
  const scopes = (
    await activeScopes(session, {
      books: null,
      capability: w.lookup,
      supportedOnly: false,
      kind: w.lookup,
    })
  ).filter(s => !w.sources || w.sources.includes(s.revision));
  for (const source of w.sources ?? [])
    if (!scopes.some(s => s.revision === source))
      builder.limit(
        limitation('missing_index', source, 'No active source of this kind'),
      );
  if (!scopes.length)
    builder.limit(
      limitation('missing_index', w.lookup, 'No active source of this kind'),
    );
  return scopes.flatMap(scope => {
    if (scope.format !== PLAIN || !scope.capabilities.includes(w.lookup)) {
      builder.limit(
        limitation(
          scope.format !== PLAIN ? 'incompatible_index' : 'missing_index',
          scope.sourceKey,
          'No readable source-entry index',
        ),
      );
      return [];
    }
    return scope.languages.map(language => ({scope, language}));
  });
}

function coverage(
  builder: BatchBuilder,
  at: Namespace,
  row: Row | undefined,
  w: Workload,
) {
  const namespace = row?.namespace
    ? (parseJson(String(row.namespace)) as {state: string})
    : null;
  const state = !namespace
    ? 'missing'
    : row?.incomplete_rows || row?.key_gap
      ? 'partial'
      : namespace.state;
  builder.coverage.push({
    source_revision_id: at.scope.revision,
    capability: w.lookup,
    extent: at.scope.id,
    language: at.language,
    state,
    limitation:
      state === 'available' || state === 'known_empty'
        ? null
        : 'Source-entry index is incomplete or unavailable',
  });
  if (state !== 'available' && state !== 'known_empty')
    builder.limit(
      limitation(
        'missing_index',
        at.scope.sourceKey,
        'Source-entry search coverage is incomplete or unavailable',
      ),
    );
  else if (!Number(row?.matching_rows))
    builder.limit(
      limitation(
        'no_match',
        at.scope.sourceKey,
        'No entry for this exact key in the checked extent',
      ),
    );
}

async function deliver(
  session: ReadSession,
  builder: BatchBuilder,
  at: Namespace,
  row: Row,
  w: Workload,
  skip: number,
) {
  return withholding(
    note => builder.limit(note),
    at.scope.sourceKey,
    async () => {
      const range = locator(row);
      if (!range || row.object_format !== PLAIN)
        throw new ReadError(
          'corrupt',
          'Source entry has no compatible wording locator',
        );
      const reference = {
        ...(parseJson(String(row.native_ref_json)) as Row),
        entry_digest: row.sha256,
      };
      const body = await readText(session, range);
      return builder.add(
        {
          kind: w.lookup,
          source: at.scope.sourceKey,
          source_revision_id: row.source_revision_id,
          attribution: parseJson(String(row.attribution_json)),
          work: at.scope.work,
          edition: at.scope.edition,
          native_reference: reference,
          key: w.key,
          language: at.language,
        },
        textParts('body', body, reference),
        skip,
      );
    },
  );
}

/** A single page, with the first undelivered entry or part as its cursor. */
async function page(
  session: ReadSession,
  builder: BatchBuilder,
  at: Namespace,
  w: Workload,
  cursor: Cursor,
): Promise<Cursor | null> {
  const rows = await session.select(EXACT_KEY, {
    requests: JSON.stringify([
      {
        ...bound(at.scope),
        family: w.lookup,
        language: at.language,
        key: w.key.trim(),
        method_version: METHOD,
        capability: w.lookup,
        after_ordinal: cursor.o - 1,
        limit: 8,
      },
    ]),
  });
  coverage(builder, at, rows[0], w);
  for (const row of rows) {
    if (row.kind !== 'entry') {
      if (row.kind === 'positions')
        builder.limit(
          limitation(
            'incompatible_index',
            at.scope.sourceKey,
            'Source-entry index has position pages instead of entries',
          ),
        );
      continue;
    }
    const o = Number(row.ordinal);
    const current = {...cursor, o, k: o === cursor.o ? cursor.k : 0};
    try {
      const left = await deliver(session, builder, at, row, w, current.k);
      if (left !== null) return {...current, k: left};
    } catch (error) {
      if (!interrupted(error) || !builder.evidence.length) throw error;
      builder.limit(limitation(error.state, at.scope.sourceKey, error.message));
      return current;
    }
  }
  return Number(rows[0]?.remaining_rows) > rows.length
    ? {...cursor, o: Number(rows.at(-1)!.ordinal) + 1, k: 0}
    : null;
}

/** Exact source-entry leads, beyond passage and package lists. Uses the shared
 *  active exact-key index and verified native ranges, never a separate search service. */
export async function discoveryBatch(
  session: ReadSession,
  w: Workload,
  token: string | null,
  guidance: string,
) {
  if (!isIdentifier(w.key, 256) || !w.key.trim())
    throw new ReadError(
      'invalid_request',
      'Give an exact source term or native entry ID',
    );
  const resumed = await resumedPosition<Cursor>(token, w, 'discovery', check);
  const builder = new BatchBuilder(session);
  const all = await namespaces(session, w, builder);
  const from = resumed
    ? all.findIndex(
        at => at.scope.id === resumed.s && at.language === resumed.l,
      )
    : 0;
  if (from < 0)
    throw new ReadError(
      'missing_index',
      'The continued source extent is no longer available',
    );
  let next: Cursor | null = null;
  for (const at of all.slice(from)) {
    const cursor =
      resumed?.s === at.scope.id && resumed.l === at.language
        ? resumed
        : start(at);
    next = cursor;
    if (!session.budget.canQuery()) break;
    next = await page(session, builder, at, w, cursor);
    if (next) break;
  }
  return builder.finish(w, {
    delivered: {lookup: w.lookup, key: w.key, sources: w.sources},
    continuation: await continueAt(w, 'discovery', next),
    guidance,
  });
}
