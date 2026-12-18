/**
 * Row builds from the bytes read back from R2 (Source Preparation §2.7), using
 * the builders of `packages/contracts/`. Addresses are verified before any row
 * is built; a failing build loads nothing.
 */
import {
  buildAidRows,
  buildPassageRows,
  buildSearchRows,
  buildUnitRows,
  readRecords,
  textAddresses,
} from '@css/contracts/src/data/index.ts';
import type {
  CheckedBuild,
  FragmentSpan,
  SourceManifest,
  Unit,
} from '@css/contracts/src/data/index.ts';
import type {Context} from '../context.ts';
import {OpError, as} from '../errors.ts';
import {objectPart} from '../common/keys.ts';
import {storedEvidence} from '../common/evidence.ts';
import {readRecordFile} from '../common/records.ts';
import {readMaps, readSchemeMeta, readUnits} from '../common/structure.ts';

async function textBuild(
  ctx: Context,
  manifest: SourceManifest & {kind: 'text'},
  parts: {chapter: string; bytes: Uint8Array}[],
  maps: CheckedBuild['maps'],
): Promise<CheckedBuild> {
  const scheme = manifest.identity.scheme;
  const tok = ctx.modules.get(manifest.id)?.source.tok;
  const meta = scheme === 'nrsva' ? null : await readSchemeMeta(ctx, scheme);
  const spans = (await readRecordFile(
    ctx,
    manifest.id,
    'word-spans',
  )) as unknown as FragmentSpan[];
  let units: Unit[] | undefined;
  if (manifest.division) {
    units = (await readUnits(ctx, manifest.division)) ?? undefined;
    if (!units)
      throw new OpError(
        'input',
        `Division ${manifest.division} has no stored units`,
      );
  }
  return as('rows', () => ({
    rows: {
      passage: buildPassageRows({
        sourceNo: manifest.no,
        parts,
        map: maps.get(scheme) ?? [],
        list: ctx.list,
        units,
        mapTokenization: meta?.tok,
        tokenization: tok,
        spans,
      }),
      search: buildSearchRows(
        manifest.no,
        parts,
        Object.keys(manifest.cite.w ?? {}),
      ),
      entry: [],
      passage_ref: [],
    },
    units:
      units && buildUnitRows(manifest.division!, scheme, units, maps, ctx.list),
    maps,
  }));
}

/** Read the evidence, verify every address, then build the source's rows. */
export async function buildRows(
  ctx: Context,
  manifest: SourceManifest,
): Promise<CheckedBuild> {
  const objects = await storedEvidence(ctx, manifest);
  const maps = await readMaps(ctx, manifest.schemes);
  await as('address', () => {
    for (const bytes of objects.values())
      if (manifest.kind === 'text') textAddresses(bytes);
      else readRecords(bytes);
  });
  if (manifest.kind === 'text')
    return textBuild(
      ctx,
      manifest,
      [...objects].map(([key, bytes]) => ({chapter: objectPart(key), bytes})),
      maps,
    );
  const parts = [...objects].map(([key, bytes]) => ({
    part: objectPart(key),
    bytes,
  }));
  const source = {
    no: manifest.no,
    id: manifest.id,
    kind: manifest.kind,
    refscheme: manifest.refscheme,
  };
  return as('rows', () => ({
    rows: {
      passage: [],
      search: [],
      ...buildAidRows(source, parts, maps, ctx.list),
    },
    maps,
  }));
}
