import {execFileSync} from 'node:child_process';
import {copyFileSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter, join} from 'node:path';
import type {
  R2ReadBucket,
  StudyReadEnvironment,
} from '../../services/study/src/read/bindings.ts';
import {study} from '../../services/study/src/coordinator.ts';
import type {Batch} from '../../services/study/src/results/batch.ts';
import {localD1} from '../maintenance/d1.ts';

export class MemoryBucket implements R2ReadBucket {
  objects = new Map<string, Uint8Array>();
  reads: {key: string; offset?: number; length?: number}[] = [];
  corrupt = new Set<string>();
  /** The bytes a provider currently fails to deliver. */
  failing: {key: string; offset: number; length: number} | null = null;
  async get(key: string, options?: {range: {offset: number; length: number}}) {
    this.reads.push({key, ...options?.range});
    const down = this.failing;
    const from = options?.range.offset ?? 0;
    const to = from + (options?.range.length ?? Infinity);
    if (
      down?.key === key &&
      from < down.offset + down.length &&
      down.offset < to
    )
      throw new Error('synthetic provider failure');
    const data = this.objects.get(key);
    if (!data) return null;
    const {offset, length} = options?.range ?? {offset: 0, length: data.length};
    const bytes = Uint8Array.from(data.subarray(offset, offset + length));
    // Every byte, so that each range inside a coalesced read is damaged.
    if (this.corrupt.has(key))
      bytes.forEach((byte, i) => (bytes[i] = byte ^ 1));
    return {arrayBuffer: async () => bytes.buffer};
  }
}

let built: {file: string; blobs: Record<string, string>} | undefined;

/** Runs the production preparers once per test process. */
function template() {
  if (built) return built;
  const dir = mkdtempSync(join(tmpdir(), 'study-direct-'));
  process.on('exit', () => rmSync(dir, {recursive: true, force: true}));
  const file = join(dir, 'template.db');
  const blobs = JSON.parse(
    execFileSync('python3', ['tests/python/study_direct_fixture.py', file], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PYTHONPATH: [
          'services/maintenance/data-preparation/src',
          'packages/shared-python/src',
          'tests/python',
        ].join(delimiter),
      },
    }),
  ) as Record<string, string>;
  built = {file, blobs};
  return built;
}

let copies = 0;

/** A private copy of the active-scope data with the Study bindings over it. */
export function directFixture(extra: Partial<StudyReadEnvironment> = {}) {
  const {file, blobs} = template();
  const copy = `${file}.${copies++}`;
  copyFileSync(file, copy);
  const db = localD1('target', copy);
  const bucket = new MemoryBucket();
  for (const [key, value] of Object.entries(blobs))
    bucket.objects.set(key, Buffer.from(value, 'base64'));
  const statements: string[] = [];
  const prepare = db.prepare.bind(db);
  db.prepare = sql => {
    statements.push(sql);
    return prepare(sql);
  };
  const env = {
    DATA_DB: db,
    PRIVATE_OBJECTS: bucket,
    MAX_PAGE_BYTES: 65536,
    REQUEST_BYTES: 262144,
    MAX_D1_CALLS: 25,
    MAX_SUBREQUESTS: 40,
    ...extra,
  };
  const ask = async (request: Parameters<typeof study>[1]) =>
    JSON.parse(JSON.stringify(await study(env, request))) as Batch;
  return {env, db, bucket, statements, ask};
}

/** Every batch of one request, followed to its end. */
export async function drain(
  ask: ReturnType<typeof directFixture>['ask'],
  request: Parameters<typeof study>[1],
) {
  const batches: Batch[] = [];
  let continuation: string | null = null;
  do {
    const batch: Batch = await ask({
      ...request,
      ...(continuation ? {continuation} : {}),
    });
    batches.push(batch);
    continuation = batch.continuation;
  } while (continuation && batches.length < 50);
  return batches;
}
