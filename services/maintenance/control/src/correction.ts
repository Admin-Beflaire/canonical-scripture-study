import {
  runAttempt,
  nextAttempt,
  type AttemptOutcome,
  type Env,
} from './attempt.ts';
import {canonicalJson, sha256, type D1Statement} from './d1.ts';
import {
  attemptCommitted,
  attemptOpen,
  activeBasis,
  basisIs,
  changed,
  guard,
  isActive,
  notExcluded,
  taskOpen,
} from './guards.ts';
import {deletionStarted, renewReferences, type TaskRef} from './publication.ts';
import {attemptId, correctionKey, saveRecord, type Intent} from './records.ts';

/** A small scope correction (Maintenance Control To-Be §4): Preparation proposes the exact old and
 *  new records of the changed rows and the basis before and after; only Control applies them, as
 *  one guarded transaction on the active generation. The batch is stored outside D1 first, so a
 *  committed correction can be replayed after a database restore. */

export type Row = Record<string, unknown>;
export interface RowChange {
  table: string;
  previous: Row | null;
  replacement: Row | null;
}
export interface CorrectionBatch {
  scope_id: string;
  expected_basis: string;
  resulting_basis: string;
  changes: RowChange[];
  objects: Row[];
}

/** Key columns of the generation-owned tables, in the order of their foreign keys. */
const KEYS: Record<string, string[]> = {
  scope_generation: ['scope_id', 'generation'],
  book_route: ['scheme', 'book_alias', 'scope_id', 'generation'],
  literary_unit: ['scope_id', 'generation', 'unit_key'],
  passage: [
    'scope_id',
    'generation',
    'scheme',
    'reference_key',
    'role',
    'unit_key',
    'piece',
  ],
  exact_key: [
    'scope_id',
    'generation',
    'family',
    'language',
    'key',
    'method_version',
    'qualifier_kind',
    'qualifier_id',
    'ordinal',
  ],
  scope_package: ['scope_id', 'generation'],
  package_entry: ['scope_id', 'generation', 'ordinal'],
  scope_statement: ['scope_id', 'generation'],
  unit_text_range: [
    'scope_id',
    'generation',
    'unit_key',
    'span_piece',
    'span_dependency_id',
    'target_scope_id',
    'target_generation',
    'target_basis_digest',
    'range_piece',
  ],
};
const ORDER = Object.keys(KEYS);
const COLUMN = /^[a-z][a-z0-9_]*$/;
const DIGEST = /^[0-9a-f]{64}$/;
const DEFAULTS: Row = {unit_key: '', qualifier_id: ''};

const isBlob = (value: unknown): value is {blob_hex: string} =>
  !!value &&
  typeof value === 'object' &&
  typeof (value as {blob_hex?: unknown}).blob_hex === 'string';

/** The SQL expression and bound value of one column. A BLOB arrives as hex; a JSON column as
 *  JSON text, canonical as Preparation stores it. */
function cell(column: string, value: unknown): [string, unknown] {
  if (isBlob(value)) return ['unhex(?)', value.blob_hex];
  if (column.endsWith('_json') && value !== null && typeof value !== 'string')
    return ['?', canonicalJson(value)];
  return ['?', value ?? null];
}

/** The digest Preparation computes for the same batch (`CorrectionBatch.digest`). */
export const batchDigest = (batch: CorrectionBatch) =>
  sha256(canonicalJson(batch));

function rowProblem(table: string, row: Row, scope: string): string | null {
  if (!Object.keys(row).every(column => COLUMN.test(column)))
    return `invalid column in ${table}`;
  if (row.scope_id !== scope) return `${table} row of another scope`;
  return KEYS[table].every(key => row[key] !== undefined || key in DEFAULTS)
    ? null
    : `${table} row lacks its key`;
}

/** The generations the changes touch, or why a change cannot be applied. */
function changesProblem(batch: CorrectionBatch): string | Set<unknown> {
  const generations = new Set<unknown>();
  for (const change of batch.changes) {
    if (!KEYS[change.table]) return `unknown table ${change.table}`;
    if (!change.previous && !change.replacement) return 'an empty change';
    for (const row of [change.previous, change.replacement])
      if (row) {
        const problem = rowProblem(change.table, row, batch.scope_id);
        if (problem) return problem;
        generations.add(row.generation);
      }
  }
  return generations;
}

/** Why the batch cannot be applied, or null. */
export function batchProblem(batch: CorrectionBatch): string | null {
  if (!DIGEST.test(batch.expected_basis) || !DIGEST.test(batch.resulting_basis))
    return 'the basis before and after must be digests';
  if (batch.expected_basis === batch.resulting_basis)
    return 'a correction must change the basis';
  const generations = changesProblem(batch);
  if (typeof generations === 'string') return generations;
  for (const row of batch.objects)
    if (
      row.scope_id !== batch.scope_id ||
      (row.state !== undefined && row.state !== 'available')
    )
      return 'an object of another scope or not available';
  return generations.size === 1 && typeof [...generations][0] === 'number'
    ? null
    : 'a correction changes exactly one generation';
}

function where(table: string, previous: Row): [string, unknown[]] {
  const parts: string[] = [];
  const args: unknown[] = [];
  for (const key of KEYS[table]) {
    parts.push(`${key} = ?`);
    args.push(previous[key] ?? DEFAULTS[key]);
  }
  // The row must still be the one proposed: by its dependency identity, else by its own columns.
  const identity: string[] =
    table === 'scope_generation'
      ? ['basis_digest']
      : 'dependency_id' in previous
        ? ['dependency_id']
        : Object.keys(previous).filter(
            column =>
              !KEYS[table].includes(column) && !column.endsWith('_json'),
          );
  for (const column of identity) {
    parts.push(`${column} IS ?`);
    args.push(previous[column] ?? null);
  }
  return [parts.join(' AND '), args];
}

function write(db: Env['db'], change: RowChange): D1Statement {
  const {table, previous, replacement} = change;
  if (!replacement) {
    const [clause, args] = where(table, previous!);
    return db.prepare(`DELETE FROM ${table} WHERE ${clause}`).bind(...args);
  }
  const cells = Object.entries(replacement).map(([column, value]) => [
    column,
    ...cell(column, value),
  ]) as Array<[string, string, unknown]>;
  if (!previous)
    return db
      .prepare(
        `INSERT INTO ${table} (${cells.map(c => c[0]).join(', ')}) VALUES (${cells.map(c => c[1]).join(', ')})`,
      )
      .bind(...cells.map(c => c[2]));
  const [clause, args] = where(table, previous);
  const set = cells.filter(([column]) => !KEYS[table].includes(column));
  return db
    .prepare(
      `UPDATE ${table} SET ${set.map(c => `${c[0]} = ${c[1]}`).join(', ')} WHERE ${clause}`,
    )
    .bind(...set.map(c => c[2]), ...args);
}

const kindOf = (change: RowChange) =>
  !change.replacement ? 'delete' : !change.previous ? 'insert' : 'update';

/** Deletes (children first), then updates, then inserts (parents first): the order the
 *  foreign keys allow. */
export function ordered(changes: RowChange[]): RowChange[] {
  const rank = (change: RowChange) => ORDER.indexOf(change.table);
  const by = (kind: string, direction: 1 | -1) =>
    changes
      .filter(change => kindOf(change) === kind)
      .sort((a, b) => direction * (rank(a) - rank(b)));
  return [...by('delete', -1), ...by('update', 1), ...by('insert', 1)];
}

function objectInsert(db: Env['db'], row: Row): D1Statement {
  const columns = Object.keys(row);
  return db
    .prepare(
      `INSERT INTO object (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
    )
    .bind(...columns.map(column => row[column] ?? null));
}

/** The statements of one correction; every write is followed by a check of its row count. */
export function correctionStatements(
  env: Env,
  task: TaskRef,
  intent: Intent,
  batch: CorrectionBatch,
): D1Statement[] {
  const {db} = env;
  const scope = batch.scope_id;
  const generation = intent.generation!;
  const statements: D1Statement[] = [
    guard(
      db,
      taskOpen(task.id, task.revision),
      attemptOpen(intent.attempt_id),
      activeBasis(scope, batch.expected_basis),
      isActive(scope, generation),
      notExcluded(scope, generation),
    ),
  ];
  for (const row of batch.objects)
    statements.push(objectInsert(db, row), guard(db, changed(1)));
  for (const change of ordered(batch.changes))
    statements.push(write(db, change), guard(db, changed(1)));
  statements.push(
    guard(db, basisIs(scope, generation, batch.resulting_basis)),
    renewReferences(db, scope, generation),
    db
      .prepare(
        `UPDATE control_attempt SET state = 'committed' WHERE attempt_id = ? AND state = 'intended'`,
      )
      .bind(intent.attempt_id),
    guard(db, attemptCommitted(intent.attempt_id)),
  );
  return statements;
}

/** New objects must already be stored with the stated size; Control never writes object bytes.
 *  No key the batch uses, new or already registered, may be one whose deletion was started. */
async function objectsStored(env: Env, batch: CorrectionBatch) {
  const used = new Set<string>();
  for (const row of batch.objects) {
    if (typeof row.object_key !== 'string') return false;
    used.add(row.object_key);
  }
  const ids = new Set<string>();
  for (const {replacement} of batch.changes)
    if (typeof replacement?.object_id === 'string')
      ids.add(replacement.object_id);
  if (ids.size) {
    const found = await env.db
      .prepare(
        `SELECT DISTINCT object_key FROM object WHERE id IN (SELECT value FROM json_each(?))`,
      )
      .bind(JSON.stringify([...ids]))
      .all<{object_key: string}>();
    for (const {object_key} of found.results) used.add(object_key);
  }
  if (batch.objects.length) {
    if (!env.objects) return false;
    for (const row of batch.objects)
      if ((await env.objects.head(row.object_key as string)) !== row.byte_count)
        return false;
  }
  return !(await deletionStarted(env, used));
}

/** The generation a correction changes: the one active now, read before the transaction. */
const activeGeneration = (env: Env, scope: string) =>
  env.db
    .prepare('SELECT active_generation AS generation FROM scope WHERE id = ?')
    .bind(scope)
    .first<{generation: number | null}>();

/** Why the batch is refused before anything is written, else the generation it changes. */
async function refusal(
  env: Env,
  batch: CorrectionBatch,
): Promise<string | {generation: number}> {
  const problem = batchProblem(batch);
  if (problem) return problem;
  const active = await activeGeneration(env, batch.scope_id);
  const changedGeneration =
    batch.changes[0]?.previous?.generation ??
    batch.changes[0]?.replacement?.generation;
  if (!active?.generation || active.generation !== changedGeneration)
    return 'the correction is not about the active generation';
  if (!(await objectsStored(env, batch)))
    return 'an object is not stored as stated or its deletion was started';
  return {generation: active.generation};
}

/** Apply one verified correction batch to the active generation of its scope; the attempt's
 *  durable intent carries the receipts it was checked with. */
export async function correctScope(
  env: Env,
  task: TaskRef,
  batch: CorrectionBatch,
  receipts: {quality_ref: string; scope_ref: string} | null = null,
): Promise<AttemptOutcome> {
  const refused = await refusal(env, batch);
  if (typeof refused === 'string')
    return {
      scope_id: batch.scope_id,
      attempt_id: '',
      state: 'blocked',
      reason: refused,
    };
  const active = refused;
  const digest = await batchDigest(batch);
  await saveRecord(env.records, correctionKey(digest), batch);
  const attempt = await nextAttempt(
    env.db,
    task,
    batch.scope_id,
    'correct',
    batch.resulting_basis,
  );
  const intent: Intent = {
    v: 1,
    kind: 'correct',
    scope_id: batch.scope_id,
    attempt_id: await attemptId(
      batch.scope_id,
      task.id,
      task.revision,
      'correct',
      attempt,
    ),
    attempt,
    task_id: task.id,
    task_revision: task.revision,
    generation: active.generation,
    input_digest: digest,
    candidate_digest: batch.resulting_basis,
    expected_basis: batch.expected_basis,
    resulting_basis: batch.resulting_basis,
    quality_ref: receipts?.quality_ref ?? null,
    scope_ref: receipts?.scope_ref ?? null,
  };
  return runAttempt(env, intent, () =>
    correctionStatements(env, task, intent, batch),
  );
}
