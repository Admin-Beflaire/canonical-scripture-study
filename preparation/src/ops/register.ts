/** `register` (Source Preparation §2.6): create or update the manifest from the module. */
import {nextSourceNo, validateManifest} from '@css/contracts/src/data/index.ts';
import type {SourceManifest} from '@css/contracts/src/data/index.ts';
import {today} from '../context.ts';
import type {Context, Rec, SourceModule} from '../context.ts';
import {OpError, as} from '../errors.ts';
import {
  deriveSchemes,
  requireModule,
  storedEvidence,
  storedRecords,
} from '../common/evidence.ts';
import {ndjson, recordsKey} from '../common/keys.ts';
import {
  makeAbsent,
  readAllManifests,
  readManifest,
  writeManifest,
} from '../common/manifest.ts';
import {admittedLicences} from '../common/licences.ts';
import {putIfChanged} from '../common/objects.ts';
import {contentId, readRecordFile} from '../common/records.ts';
import {placeMaterial} from './placement.ts';
import {args} from './types.ts';
import type {Handler} from './types.ts';

interface Args {
  admission?: string;
  version?: string;
  pins?: {name: string; sha256: string}[];
  valuable?: boolean;
  reason?: string;
  replaces?: string;
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The approval an approved-version module records with `admission`, `version` and `pins`. */
function approval(module: SourceModule, a: Args) {
  if (
    !module.source.approved_version ||
    !a.admission ||
    a.version === undefined
  )
    return undefined;
  const names = module.source.inputs.map(input => input.name).sort();
  const pins = [...(a.pins ?? [])].sort((x, y) => (x.name < y.name ? -1 : 1));
  if (
    !same(
      names,
      pins.map(pin => pin.name),
    )
  )
    throw new OpError(
      'input',
      'pins must name every declared input exactly once',
    );
  return {version: a.version, decision: a.admission, pins};
}

/** Manifest fields taken from the module; `version` only `prepare` sets. */
function fromModule(
  module: SourceModule,
  stored: Partial<SourceManifest>,
  cite: Rec,
) {
  const {source} = module;
  const identity = {...source.identity, version: stored.identity?.version};
  if (identity.version === undefined) delete identity.version;
  return {
    kind: source.kind,
    identity,
    ...(source.kind === 'text' ? {} : {refscheme: source.refscheme}),
    cite,
    division: source.division ?? null,
  };
}

/** Active corrections of the replaced source, under their content identities. */
async function carried(ctx: Context, replaced: SourceManifest): Promise<Rec[]> {
  return (await readRecordFile(ctx, replaced.id, 'corrections'))
    .filter(line => line.status === 'active')
    .map(line => {
      const {id, date: _d, evidence: _e, status: _s, ...rest} = line;
      void [_d, _e, _s];
      return {
        id: contentId('c', rest),
        ...rest,
        evidence: `${replaced.id}/${String(id)}`,
        date: today(ctx),
        status: 'active',
      };
    });
}

/** Add each carried `by` label with its replaced text; a label the module gives another text fails. */
function carriedCite(
  module: SourceModule,
  replaced: SourceManifest,
  lines: Rec[],
): Rec {
  const by: Record<string, string> = {...(module.source.cite.by ?? {})};
  const old = (replaced.cite.by ?? {}) as Record<string, string>;
  for (const label of new Set(lines.map(line => String(line.by)))) {
    if (by[label] !== undefined && by[label] !== old[label])
      throw new OpError(
        'input',
        `Carried label ${label} has another text in this module`,
      );
    if (old[label] !== undefined) by[label] = old[label];
  }
  return {...module.source.cite, by};
}

async function create(
  ctx: Context,
  module: SourceModule,
  a: Args,
): Promise<Rec> {
  const id = module.source.id;
  if (!a.admission)
    throw new OpError('rights', `${id} has no recorded admission`);
  let cite: Rec = {...module.source.cite};
  let lines: Rec[] = [];
  if (a.replaces) {
    const replaced = await readManifest(ctx, a.replaces);
    if (!replaced || replaced.removed || replaced.kind !== module.source.kind)
      throw new OpError('input', `${a.replaces} cannot be replaced by ${id}`);
    lines = await carried(ctx, replaced);
    cite = carriedCite(module, replaced, lines);
  }
  const all = await readAllManifests(ctx);
  const approved = approval(module, a);
  // The inventory is committed by preparation from verified inputs.
  delete cite.w;
  const fields = fromModule(module, {}, cite);
  const manifest = {
    format: 1,
    id,
    no: nextSourceNo(all),
    ...fields,
    rights: {...sourceRights(ctx, module), admission: a.admission},
    schemes: [
      fields.kind === 'text'
        ? String(module.source.identity.scheme)
        : String(module.source.refscheme),
    ],
    replaces: a.replaces ?? null,
    spec: '',
    valuable: a.valuable ?? false,
    valuable_reason: a.valuable ? (a.reason ?? null) : null,
    inputs: [],
    basis: [],
    acceptance: null,
    accepted: null,
    indexed: null,
    removed: null,
    superseded: [],
    ...(approved ? {approved} : {}),
  } as unknown as SourceManifest;
  // Every check of the new manifest runs before the first write.
  await as('input', () => validateManifest(manifest));
  if (lines.length) {
    const own = await readRecordFile(ctx, id, 'corrections');
    const known = new Set(own.map(line => line.id));
    await putIfChanged(
      ctx,
      ctx.maintenance,
      recordsKey(id, 'corrections'),
      ndjson([...own, ...lines.filter(line => !known.has(line.id))]),
    );
  }
  await writeManifest(ctx, manifest, null);
  return {no: manifest.no, carried: lines.length};
}

/** The manifest `rights` without `admission`: the admitted references and the source's own notices. */
const sourceRights = (ctx: Context, module: SourceModule) => ({
  licences: admittedLicences(module.source, ctx.licences),
  notices: module.source.notices,
});

/** The licence basis admission covers: the references with their revisions and terms digests. */
const basis = (rights: Rec) => JSON.stringify(rights.licences ?? null);

/**
 * The evidence scope of the admitted references: which records, scopes, releases and exclusions
 * apply, without the terms digests. A change here can change what the evidence may contain.
 */
const evidenceScope = (rights: Rec) =>
  JSON.stringify(
    ((rights.licences ?? []) as Rec[]).map(
      ({record, input, excluded, revision}) => [
        record,
        input,
        excluded,
        revision,
      ],
    ),
  );

/** What `register` refuses on an existing manifest (Preparation §2.6). */
function refuseUpdate(
  module: SourceModule,
  stored: SourceManifest,
  rights: Rec,
  a: Args,
): void {
  const {source} = module;
  if (a.replaces !== undefined && a.replaces !== stored.replaces)
    throw new OpError(
      'input',
      'replaces applies only when creating a new edition',
    );
  if (
    source.kind !== stored.kind ||
    // An approved version is named in its edition: approving the next one updates the source.
    (!approval(module, a) &&
      !same(source.identity.edition, stored.identity.edition))
  )
    throw new OpError('input', 'Another kind or edition is a new source');
  if (stored.removed && !a.admission)
    throw new OpError(
      'rights',
      `${stored.id} is removed; a new admission is required`,
    );
  if (basis(rights) !== basis(stored.rights) && !a.admission)
    throw new OpError(
      'rights',
      'A changed licence basis needs a new admission',
    );
}

/** The module's metadata over the stored manifest, keeping carried labels and `version`. */
function updated(
  module: SourceModule,
  stored: SourceManifest,
  rights: Rec,
  a: Args,
) {
  const {source} = module;
  const newBy = source.cite.by ?? {};
  const keptBy = Object.fromEntries(
    Object.entries((stored.cite.by ?? {}) as Record<string, string>).filter(
      ([label]) => !(label in newBy),
    ),
  );
  const approved = approval(module, a) ?? stored.approved ?? undefined;
  const admission =
    a.admission ?? (stored.rights as {admission?: string}).admission;
  const cite: Rec = {...source.cite, by: {...keptBy, ...newBy}};
  delete cite.w;
  const held = stored.cite.w as Record<string, string> | undefined;
  if (held)
    cite.w = Object.fromEntries(
      Object.entries(held).map(([siglum, description]) => [
        siglum,
        Object.hasOwn(source.cite.w ?? {}, siglum)
          ? source.cite.w![siglum]
          : description,
      ]),
    );
  return {
    ...stored,
    ...fromModule(module, stored, cite),
    rights: {...rights, admission},
    removed: a.admission ? null : stored.removed,
    ...(approved ? {approved} : {}),
    ...(a.valuable === true && stored.valuable
      ? {valuable_reason: a.reason}
      : {}),
  } as SourceManifest;
}

const schemeOf = (m: SourceManifest) =>
  m.kind === 'text' ? m.identity.scheme : m.refscheme;

async function update(
  ctx: Context,
  module: SourceModule,
  stored: SourceManifest,
  a: Args,
): Promise<Rec> {
  const rights = sourceRights(ctx, module);
  refuseUpdate(module, stored, rights, a);
  let next = updated(module, stored, rights, a);
  // A new approved version, the edition that names it or a new evidence scope makes the source absent with acceptance cleared,
  // so its evidence is prepared and checked again before publication under the new admission.
  if (
    !same(next.approved, stored.approved ?? undefined) ||
    !same(module.source.identity.edition, stored.identity.edition) ||
    evidenceScope(next.rights) !== evidenceScope(stored.rights)
  ) {
    next = await makeAbsent(ctx, stored, true, next);
  } else if (
    schemeOf(next) !== schemeOf(stored) ||
    (next.division ?? null) !== (stored.division ?? null)
  ) {
    const records = storedRecords(await storedEvidence(ctx, stored));
    next = await makeAbsent(ctx, stored, false, {
      ...next,
      schemes: deriveSchemes(next, records),
    });
  }
  if (a.valuable !== undefined)
    return {placed: await placeMaterial(ctx, next, a.valuable, a.reason)};
  await writeManifest(ctx, next);
  return {};
}

export const register: Handler = async (ctx, step) => {
  const module = requireModule(ctx, step.source!);
  const stored = await readManifest(ctx, module.source.id);
  return stored
    ? update(ctx, module, stored, args<Args>(step))
    : create(ctx, module, args<Args>(step));
};
