/**
 * Manifest reads for `source_status` (Control MCP and Task Execution §2.4)
 * through the MAINTENANCE binding; Control never reads the Data databases.
 */
import {manifestKey} from '@css/contracts/src/data/keys.ts';
import type {SourceManifest} from '@css/contracts/src/data/manifest.ts';
import {SOURCE_ID} from './registry.ts';

const PREFIX = 'backup/sources/';
export const PAGE = 40;

/** The read surface of an R2 bucket that source status uses. */
export interface ManifestBucket {
  get(key: string): Promise<{text(): Promise<string>} | null>;
  list(options: {
    prefix: string;
    delimiter: string;
    limit: number;
    cursor?: string;
  }): Promise<{
    delimitedPrefixes: string[];
    truncated: boolean;
    cursor?: string;
  }>;
}

type Inputs = {key: string; url?: string; retrieved: string; bytes: number}[];

/** An input's name is its committed file name without the digest suffix (Source Records §2.9). */
const inputName = (key: string) =>
  key.slice(key.lastIndexOf('/') + 1).replace(/\.[0-9a-f]{16}$/, '');

/** The status fields of one manifest. */
export function sourceView(m: SourceManifest) {
  const identity = m.identity as Record<string, unknown>;
  const approved = m.approved as {version?: unknown} | null | undefined;
  return {
    id: m.id,
    no: m.no,
    kind: m.kind,
    identity: {
      name: identity.name,
      edition: identity.edition,
      version: identity.version,
      scheme: identity.scheme,
    },
    refscheme: 'refscheme' in m ? m.refscheme : undefined,
    division: m.division ?? null,
    schemes: m.schemes,
    replaces: m.replaces ?? null,
    approved: approved ? {version: approved.version} : null,
    valuable: m.valuable,
    spec: m.spec,
    acceptance: m.acceptance ?? null,
    accepted: m.accepted ?? null,
    indexed: m.indexed ?? null,
    removed: m.removed ?? null,
    superseded: m.superseded ?? [],
    changed: m.changed ?? null,
    inputs: (m.inputs as Inputs).map(input => ({
      name: inputName(input.key),
      url: input.url ?? null,
      retrieved: input.retrieved,
      bytes: input.bytes,
    })),
  };
}

async function readManifest(bucket: ManifestBucket, id: string) {
  const object = await bucket.get(manifestKey(id));
  return object ? (JSON.parse(await object.text()) as SourceManifest) : null;
}

/** One source, or null when it has no manifest. */
export async function sourceStatus(bucket: ManifestBucket, id: string) {
  const manifest = await readManifest(bucket, id);
  return manifest && sourceView(manifest);
}

/** Up to PAGE sources in id order, with a cursor for the rest. */
export async function sourceList(bucket: ManifestBucket, cursor?: string) {
  const page = await bucket.list({
    prefix: PREFIX,
    delimiter: '/',
    limit: PAGE,
    ...(cursor ? {cursor} : {}),
  });
  const ids = page.delimitedPrefixes
    .map(prefix => prefix.slice(PREFIX.length, -1))
    .filter(id => SOURCE_ID.test(id));
  const manifests = await Promise.all(ids.map(id => readManifest(bucket, id)));
  return {
    sources: manifests.flatMap(m => (m ? [sourceView(m)] : [])),
    ...(page.truncated && page.cursor ? {cursor: page.cursor} : {}),
  };
}
