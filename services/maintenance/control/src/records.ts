import {canonicalJson, sha256} from './d1.ts';
import type {ObjectStore, RecordStore} from './store.ts';

/** Immutable private records outside D1 (Maintenance Control To-Be §4): the intent written
 *  before a guarded transaction, its terminal receipt, withdrawals and correction inputs.
 *  A record is created once; writing identical text again is how a lost response is repeated. */

export type AttemptKind = 'publish' | 'restore' | 'correct';
export type Terminal = 'committed' | 'rejected';

/** The fields Preparation's replay compares (`PublicationIntent`); their digest names the attempt's intent. */
export interface IntentCore {
  scope_id: string;
  attempt_id: string;
  input_digest: string;
  candidate_digest: string;
  expected_basis: string | null;
  resulting_basis: string;
}
export interface Intent extends IntentCore {
  v: 1;
  kind: AttemptKind;
  task_id: string;
  task_revision: number;
  attempt: number;
  generation: number | null;
  quality_ref: string | null;
  scope_ref: string | null;
}
export interface Receipt {
  v: 1;
  scope_id: string;
  attempt_id: string;
  intent_digest: string;
  state: Terminal;
  resulting_basis: string | null;
  reason?: string;
}
export interface Withdrawal {
  v: 1;
  subject: string;
  sequence: number;
  active: boolean;
  decision_ref: string;
  task_id: string;
  task_revision: number;
}

export const intentKey = (scope: string, attempt: string) =>
  `records/intents/${scope}/${attempt}.json`;
export const receiptKey = (scope: string, attempt: string) =>
  `records/receipts/${scope}/${attempt}.json`;
export const withdrawalKey = (subject: string, sequence: number) =>
  `records/withdrawals/${subject}/${String(sequence).padStart(10, '0')}.json`;
/** Written before an object is deleted, so a restored database can never serve or reuse the key. */
export const deletionKey = (objectKey: string) =>
  `records/deletions/${objectKey}.json`;
export const correctionKey = (digest: string) =>
  `records/corrections/${digest}.json`;

export const attemptId = (
  scope_id: string,
  task_id: string,
  task_revision: number,
  kind: AttemptKind,
  attempt: number,
) => sha256(canonicalJson({scope_id, task_id, task_revision, kind, attempt}));

export const coreOf = ({
  scope_id,
  attempt_id,
  input_digest,
  candidate_digest,
  expected_basis,
  resulting_basis,
}: IntentCore): IntentCore => ({
  scope_id,
  attempt_id,
  input_digest,
  candidate_digest,
  expected_basis,
  resulting_basis,
});
/** Equal to Preparation's `PublicationIntent.digest` for the same six fields. */
export const intentDigest = (intent: IntentCore) =>
  sha256(canonicalJson(coreOf(intent)));

const size = (text: string) => new TextEncoder().encode(text).length;

/** Read one record, or null when none is stored or it is not valid JSON. */
export async function readRecord<T>(
  store: ObjectStore,
  key: string,
): Promise<T | null> {
  const bytes = await store.head(key);
  if (bytes === null) return null;
  const text = await store.read(key, bytes);
  if (text === null) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** Create the record once and read it back. Identical text already stored is accepted; any other
 *  text under the key is a conflict and is never overwritten. */
export async function saveRecord(
  store: RecordStore,
  key: string,
  value: unknown,
): Promise<void> {
  const text = canonicalJson(value);
  if (!(await store.create(key, text))) {
    const existing = await store.read(key, size(text));
    if (existing !== text) throw new Error(`Record ${key} already differs`);
  }
  if ((await store.read(key, size(text))) !== text)
    throw new Error(`Record ${key} was not stored as written`);
}

/** Every key under a prefix, in order. Bounded by the prefix, never a bucket scan. */
export async function keysUnder(
  store: ObjectStore,
  prefix: string,
): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await store.list(prefix, cursor);
    keys.push(...page.objects.map(item => item.key));
    cursor = page.cursor;
  } while (cursor);
  return keys.sort();
}
