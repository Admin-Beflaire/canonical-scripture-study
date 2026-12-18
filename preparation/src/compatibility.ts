/** Release compatibility of Study and Control, with reads only (Preparation §2.2, Control §2.7). */
import {createHash} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {appliedHead} from '@css/control/tasks';
import type {Sql} from '@css/control/tasks';
import {OpError} from './errors.ts';

export interface WorkerVersion {
  message: string;
  /** D1 binding name → database ID. */
  d1: Record<string, string>;
}

export interface CompatDeps {
  instance: string;
  ids: {TEXT_DB_ID: string; SAIDS_DB_ID: string; CONTROL_DB_ID: string};
  /** The single version a Worker serves at 100 %; refuses a split or missing deployment. */
  activeVersion(script: string): Promise<WorkerVersion>;
  database(id: string): Sql;
  /** The checkout root. */
  root: string;
}

/** The last migration file name of a database directory in the checkout. */
export function checkoutHead(root: string, db: string): string {
  const files = readdirSync(join(root, 'migrations', db))
    .filter(name => name.endsWith('.sql'))
    .sort();
  if (!files.length)
    throw new OpError('internal', `No migrations for ${db} in the checkout`);
  return files.at(-1)!;
}

/** First 16 hex of the SHA-256 of the checkout's operation registry. */
export const registryDigest = (root: string) =>
  createHash('sha256')
    .update(readFileSync(join(root, 'apps/control/src/registry.ts')))
    .digest('hex')
    .slice(0, 16);

const STUDY = /^commit [0-9a-f]{40} text (\S+) saids (\S+)$/;
const CONTROL = /^commit [0-9a-f]{40} control (\S+) registry ([0-9a-f]{16})$/;

/** Every mismatch as safe context (database, heads, digests); empty when compatible. */
export async function compatibility(deps: CompatDeps): Promise<string[]> {
  const mismatches: string[] = [];
  const study = await deps.activeVersion(`css-${deps.instance}-study`);
  const control = await deps.activeVersion(`css-${deps.instance}-control`);
  const s = STUDY.exec(study.message);
  const c = CONTROL.exec(control.message);
  if (!s) mismatches.push('study: version message has no text and saids heads');
  if (!c)
    mismatches.push(
      'control: version message has no control head and registry digest',
    );
  const bindings: [string, WorkerVersion, keyof CompatDeps['ids']][] = [
    ['TEXT_DB', study, 'TEXT_DB_ID'],
    ['SAIDS_DB', study, 'SAIDS_DB_ID'],
    ['CONTROL_DB', control, 'CONTROL_DB_ID'],
  ];
  for (const [binding, version, id] of bindings)
    if (version.d1[binding] !== deps.ids[id])
      mismatches.push(`${binding}: binding does not name ${id}`);
  const databases: [string, string | undefined, keyof CompatDeps['ids']][] = [
    ['text', s?.[1], 'TEXT_DB_ID'],
    ['saids', s?.[2], 'SAIDS_DB_ID'],
    ['control', c?.[1], 'CONTROL_DB_ID'],
  ];
  for (const [db, version, id] of databases) {
    const checkout = checkoutHead(deps.root, db);
    const applied = await appliedHead(deps.database(deps.ids[id]));
    if (version !== checkout || applied !== checkout)
      mismatches.push(
        `${db}: version ${version ?? '-'}, applied ${applied ?? '-'}, checkout ${checkout}`,
      );
  }
  const digest = registryDigest(deps.root);
  if (c && c[2] !== digest)
    mismatches.push(`control registry: version ${c[2]}, checkout ${digest}`);
  return mismatches;
}

interface Deployment {
  versions?: {version_id?: string; percentage?: number}[];
}
interface VersionDetail {
  annotations?: Record<string, string>;
  resources?: {
    bindings?: {
      type?: string;
      name?: string;
      id?: string;
      database_id?: string;
    }[];
  };
}

/** Read a Worker's active version through the Workers API. */
export async function readActiveVersion(
  get: <T>(what: string, path: string) => Promise<T>,
  script: string,
): Promise<WorkerVersion> {
  const {deployments} = await get<{deployments?: Deployment[]}>(
    'Workers deployments',
    `/workers/scripts/${script}/deployments`,
  );
  const versions = deployments?.[0]?.versions ?? [];
  if (
    versions.length !== 1 ||
    versions[0].percentage !== 100 ||
    !versions[0].version_id
  )
    throw new OpError(
      'provider',
      `${script}: no single version deployed at 100 %`,
    );
  const detail = await get<VersionDetail>(
    'Workers version',
    `/workers/scripts/${script}/versions/${versions[0].version_id}`,
  );
  const d1 = Object.fromEntries(
    (detail.resources?.bindings ?? [])
      .filter(b => b.type === 'd1' && b.name)
      .map(b => [b.name!, b.id ?? b.database_id ?? '']),
  );
  return {message: detail.annotations?.['workers/message'] ?? '', d1};
}
