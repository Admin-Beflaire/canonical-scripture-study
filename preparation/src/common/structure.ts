/** Stored reference schemes and literary divisions (Source Records §2.10, Preparation §2.6). */
import type {
  Division,
  DivisionStores,
  MapLine,
  SchemeMaps,
  Unit,
} from '@css/contracts/src/data/index.ts';
import type {Context} from '../context.ts';
import {OpError} from '../errors.ts';
import {stores} from './manifest.ts';
import {
  divisionKey,
  ndjson,
  parseNdjson,
  schemeKey,
  text,
  utf8,
} from './keys.ts';
import {putIfChanged} from './objects.ts';

export interface SchemeMeta {
  scheme: string;
  name: string;
  basis: string;
  tok: string;
  by: string;
}
export interface DivisionMeta {
  division: string;
  scheme: string;
  books: string[];
  basis: string;
  by: string;
}

const json = async <T>(ctx: Context, key: string): Promise<T | null> => {
  const bytes = await ctx.maintenance.get(key);
  return bytes ? (JSON.parse(text(bytes)) as T) : null;
};
const lines = async <T>(ctx: Context, key: string): Promise<T[] | null> => {
  const bytes = await ctx.maintenance.get(key);
  return bytes ? (parseNdjson(bytes) as T[]) : null;
};

export const readSchemeMeta = (ctx: Context, scheme: string) =>
  json<SchemeMeta>(ctx, schemeKey(scheme, 'scheme.json'));
export const readMap = (ctx: Context, scheme: string) =>
  lines<MapLine>(ctx, schemeKey(scheme, 'map.ndjson'));
export const readDivisionMeta = (ctx: Context, division: string) =>
  json<DivisionMeta>(ctx, divisionKey(division, 'division.json'));
export const readUnits = (ctx: Context, division: string) =>
  lines<Unit>(ctx, divisionKey(division, 'units.ndjson'));

/** The maps of these schemes; `nrsva` is built in, any other needs its stored map. */
export async function readMaps(
  ctx: Context,
  schemes: readonly string[],
): Promise<Map<string, MapLine[]>> {
  const maps = new Map<string, MapLine[]>();
  for (const scheme of new Set(schemes)) {
    if (scheme === 'nrsva') continue;
    const map = await readMap(ctx, scheme);
    if (!map)
      throw new OpError(
        'input',
        `Scheme ${scheme} has no stored map; run scheme first`,
      );
    maps.set(scheme, map);
  }
  return maps;
}

/** Every stored division in the given scheme, for its unit rows. */
export async function divisionsInScheme(
  ctx: Context,
  scheme: string,
): Promise<Division[]> {
  const ids = (await ctx.maintenance.list('backup/divisions/'))
    .map(
      ({key}) => /^backup\/divisions\/([^/]+)\/division\.json$/.exec(key)?.[1],
    )
    .filter((id): id is string => id !== undefined);
  const result: Division[] = [];
  for (const id of ids) {
    const meta = await readDivisionMeta(ctx, id);
    if (meta?.scheme !== scheme) continue;
    result.push({id, scheme, units: (await readUnits(ctx, id)) ?? []});
  }
  return result;
}

export const writeJson = (ctx: Context, key: string, value: unknown) =>
  putIfChanged(ctx, ctx.maintenance, key, utf8(JSON.stringify(value) + '\n'));

/** The division contract's stores: units and maps are written only when they differ. */
export function divisionStores(ctx: Context): DivisionStores {
  return {
    ...stores(ctx),
    async writeDivision(division) {
      await putIfChanged(
        ctx,
        ctx.maintenance,
        divisionKey(division.id, 'units.ndjson'),
        ndjson(division.units),
      );
    },
    async writeMap(scheme, map) {
      await putIfChanged(
        ctx,
        ctx.maintenance,
        schemeKey(scheme, 'map.ndjson'),
        ndjson(map),
      );
    },
  };
}

export type {SchemeMaps};
