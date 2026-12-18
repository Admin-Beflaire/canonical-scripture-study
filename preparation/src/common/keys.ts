/** Maintenance and evidence keys preparation writes (Source Records §2.3). */
import {createHash} from 'node:crypto';
import {manifestKey, sourceId} from '@css/contracts/src/data/index.ts';
import type {SourceKind} from '@css/contracts/src/data/index.ts';

export {manifestKey};

const backup = (id: string) => `backup/sources/${sourceId(id)}/`;

export const recordsKey = (id: string, name: string) =>
  `${backup(id)}records/${name}.ndjson`;
export const recordsPrefix = (id: string) => `${backup(id)}records/`;
export const preparedPrefix = (id: string) => `${backup(id)}prepared/`;
export const inputsPrefix = (id: string, valuable: boolean) =>
  valuable ? `${backup(id)}inputs/` : `work/sources/${sourceId(id)}/inputs/`;
export const workPrefix = (id: string) => `work/sources/${sourceId(id)}/`;
export const suppliedKey = (id: string, name: string) =>
  `${workPrefix(id)}supplied/${name}`;

/** Evidence prefix of a source by kind: `text/`, `art/` or `rel/`. */
export function evidencePrefix(kind: SourceKind, id: string): string {
  const root = kind === 'text' ? 'text' : kind === 'relation' ? 'rel' : 'art';
  return `${root}/${sourceId(id)}/`;
}

/** The evidence key part (chapter label or part) of an evidence key. */
export const objectPart = (key: string) =>
  key.slice(key.lastIndexOf('/') + 1).replace(/\.ndjson$/, '');

export const schemeKey = (scheme: string, file: 'scheme.json' | 'map.ndjson') =>
  `backup/schemes/${scheme}/${file}`;
export const divisionKey = (
  division: string,
  file: 'division.json' | 'units.ndjson',
) => `backup/divisions/${division}/${file}`;

export const sha256 = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');
export const md5 = (bytes: Uint8Array) =>
  createHash('md5').update(bytes).digest('hex');

/** A committed input's file: its name, `.` and the first 16 hex of its SHA-256. */
export const inputFile = (name: string, digest: string) =>
  `${name}.${digest.slice(0, 16)}`;
/** The input name of a committed key, without the digest suffix. */
export const inputName = (key: string) =>
  key.slice(key.lastIndexOf('/') + 1).replace(/\.[0-9a-f]{16}$/, '');

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', {fatal: true});
export const utf8 = (text: string) => encoder.encode(text);
export const text = (bytes: Uint8Array) => decoder.decode(bytes);

/** NDJSON lines: one JSON value per line, each ending in a newline. */
export const ndjson = (lines: readonly unknown[]) =>
  utf8(lines.map(line => JSON.stringify(line) + '\n').join(''));
export const parseNdjson = (bytes: Uint8Array): Record<string, unknown>[] =>
  text(bytes)
    .split('\n')
    .filter(line => line !== '')
    .map(line => JSON.parse(line) as Record<string, unknown>);
