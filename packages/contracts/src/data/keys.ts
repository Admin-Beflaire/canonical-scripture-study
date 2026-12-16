import {parseLabel} from './labels.ts';

const ID = /^[a-z][a-z0-9-]{1,39}$/;
const PART = /^[0-9A-Za-z._-]{1,64}$/;

function check(pattern: RegExp, value: string, what: string): string {
  if (!pattern.test(value)) throw new Error(`Invalid ${what}: ${value}`);
  return value;
}

export const sourceId = (id: string) => check(ID, id, 'source id');

/** `text/<id>/<chapter label>.ndjson`: one object per native chapter. */
export function textKey(id: string, chapter: string): string {
  if (parseLabel(chapter).verse !== undefined)
    throw new Error(`Not a chapter label: ${chapter}`);
  return `text/${sourceId(id)}/${chapter}.ndjson`;
}

export const articleKey = (id: string, part: string) =>
  `art/${sourceId(id)}/${check(PART, part, 'part')}.ndjson`;

export const relationKey = (id: string, part: string) =>
  `rel/${sourceId(id)}/${check(PART, part, 'part')}.ndjson`;

/** Maintenance bucket: the manifest, and prepared evidence of a valuable source. */
export const manifestKey = (id: string) =>
  `backup/sources/${sourceId(id)}/manifest.json`;

export const preparedKey = (id: string, evidenceKey: string) =>
  `backup/sources/${sourceId(id)}/prepared/${evidenceKey}`;
