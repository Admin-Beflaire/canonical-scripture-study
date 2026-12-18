/**
 * Source rights from the provider licence records of `collection/licences/`. A source module
 * names the records and scopes that apply; `register` records those references in the manifest
 * with the admission, and `index` resolves them into the catalogue's `rights` projection.
 */
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import type {SourceJson} from '../context.ts';
import {OpError} from '../errors.ts';
import {sha256} from './keys.ts';

/** One scope of a provider record: the inputs it covers and their recorded terms. */
export interface LicenceScope {
  inputs: string[];
  revision: string;
  licence: string;
  licence_url?: string;
  attribution: string;
  conditions?: string[];
  permissions?: string[];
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

/** A reference as admitted: with the scope's revision and the digest of its material terms. */
export interface AdmittedRef extends LicenceRef {
  revision: string;
  terms: string;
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

/**
 * Digest of what admission covers: the licence, its link, conditions and permissions. Attribution
 * wording, provider requests, notes and evidence are factual metadata, corrected without admission.
 */
const termsOf = (scope: LicenceScope) =>
  sha256(
    new TextEncoder().encode(
      JSON.stringify([
        scope.licence,
        scope.licence_url ?? null,
        scope.conditions ?? [],
        scope.permissions ?? [],
      ]),
    ),
  ).slice(0, 16);

/** The references `register` records: each with its scope's revision and terms digest. */
export function admittedLicences(
  source: SourceJson,
  records: ReadonlyMap<string, LicenceRecord>,
): AdmittedRef[] {
  if (!source.licences.some(ref => !ref.excluded))
    throw new OpError(
      'input',
      `${source.id} names no applicable licence record`,
    );
  return source.licences.map(ref => {
    const scope = scopeOf(records, ref);
    return {...ref, revision: scope.revision, terms: termsOf(scope)};
  });
}

const unique = (values: (string | undefined)[]) => [
  ...new Set(values.filter((value): value is string => !!value)),
];

/**
 * The catalogue `rights` projection, resolved at index time from the admitted references: the
 * applicable scopes' licences, first link, attributions, provider requests and scope notes, then
 * the source's own notices and one notice per excluded part. A reference whose scope no longer
 * resolves to the admitted revision and terms fails as `rights` until `register` records a new
 * admission.
 */
export function catalogueRights(
  id: string,
  rights: {licences: AdmittedRef[]; notices: string[]},
  records: ReadonlyMap<string, LicenceRecord>,
) {
  const resolved = rights.licences.map(ref => {
    const scope = scopeOf(records, ref);
    if (scope.revision !== ref.revision || termsOf(scope) !== ref.terms)
      throw new OpError(
        'rights',
        `The ${ref.record} licence terms of ${id} changed since its admission; register it with a new admission`,
      );
    return {ref, scope};
  });
  const applied = resolved.filter(({ref}) => !ref.excluded);
  const urls = unique(applied.map(({scope}) => scope.licence_url));
  return {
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
      ...rights.notices,
      ...resolved
        .filter(({ref}) => ref.excluded)
        .map(
          ({ref, scope}) =>
            `Not included: ${ref.excluded} (${records.get(ref.record)!.provider}: ${scope.licence}).`,
        ),
    ],
  };
}
