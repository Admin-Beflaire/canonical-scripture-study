/**
 * Source rights from the provider licence records of `collection/licences/`: a source module
 * names the records and scopes that apply, and `register` resolves them into the manifest.
 */
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import type {SourceJson} from '../context.ts';
import {OpError} from '../errors.ts';

/** One scope of a provider record: the inputs it covers and their recorded terms. */
export interface LicenceScope {
  inputs: string[];
  revision: string;
  licence: string;
  licence_url?: string;
  attribution: string;
  provider_requests?: string[];
  scope_note?: string;
}

export interface LicenceRecord {
  provider: string;
  scopes: LicenceScope[];
}

/** A module's reference: the record, the scope's input when the record has several, and `excluded` naming material left out. */
export interface LicenceRef {
  record: string;
  input?: string;
  excluded?: string;
}

/** The provider records under `dir`, none when it is absent; the legacy reference map is not a record. */
export function loadLicences(dir: URL): ReadonlyMap<string, LicenceRecord> {
  if (!existsSync(dir)) return new Map();
  return new Map(
    readdirSync(dir)
      .filter(
        name => name.endsWith('.json') && name !== 'legacy-references.json',
      )
      .map(name => [
        name.slice(0, -'.json'.length),
        JSON.parse(readFileSync(new URL(name, dir), 'utf8')) as LicenceRecord,
      ]),
  );
}

function scopeOf(
  records: ReadonlyMap<string, LicenceRecord>,
  ref: LicenceRef,
): LicenceScope {
  const record = records.get(ref.record);
  const scopes =
    record?.scopes.filter(
      scope => ref.input === undefined || scope.inputs.includes(ref.input),
    ) ?? [];
  if (scopes.length !== 1)
    throw new OpError(
      'input',
      `Licence reference ${ref.record}${ref.input ? `/${ref.input}` : ''} does not name exactly one recorded scope`,
    );
  return scopes[0];
}

const unique = (values: (string | undefined)[]) => [
  ...new Set(values.filter((value): value is string => !!value)),
];

/**
 * The manifest `rights` without `admission`: the resolved references, and the catalogue fields
 * (`license`, `url`, `attribution`, `notices`) composed from the applicable scopes, the module's
 * own notices and a notice for each excluded part.
 */
export function resolveRights(
  source: SourceJson,
  records: ReadonlyMap<string, LicenceRecord>,
) {
  if (!source.licences.some(ref => !ref.excluded))
    throw new OpError(
      'input',
      `${source.id} names no applicable licence record`,
    );
  const resolved = source.licences.map(ref => ({
    ref,
    scope: scopeOf(records, ref),
  }));
  const applied = resolved.filter(({ref}) => !ref.excluded);
  const urls = unique(applied.map(({scope}) => scope.licence_url));
  return {
    licences: resolved.map(({ref, scope}) => ({
      ...ref,
      revision: scope.revision,
    })),
    license: unique(applied.map(({scope}) => scope.licence)).join('; '),
    url: urls[0] ?? '',
    attribution: unique(applied.map(({scope}) => scope.attribution)).join('; '),
    notices: [
      ...urls.slice(1).map(url => `Licence: ${url}`),
      ...unique(
        applied.flatMap(({scope}) => [
          ...(scope.provider_requests ?? []),
          scope.scope_note,
        ]),
      ),
      ...source.notices,
      ...resolved
        .filter(({ref}) => ref.excluded)
        .map(
          ({ref, scope}) =>
            `Not included: ${ref.excluded} (${records.get(ref.record)!.provider}: ${scope.licence}).`,
        ),
    ],
  };
}
