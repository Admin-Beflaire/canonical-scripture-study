import {applyUnitRows, withdraw} from './indexing.ts';
import type {DataStores} from './indexing.ts';
import {buildUnitRows, sameBlocks} from './literary-units.ts';
import type {Unit} from './literary-units.ts';
import type {SourceManifest} from './manifest.ts';
import type {MapLine, VerseList} from './scheme-map.ts';
import type {SchemeMaps} from './reference-intervals.ts';

export interface Division {
  id: string;
  scheme: string;
  units: readonly Unit[];
}
export interface DivisionStores extends DataStores {
  writeDivision(division: Division): Promise<void>;
  writeMap(scheme: string, lines: readonly MapLine[]): Promise<void>;
}

/** Apply stored units even when the file is unchanged, so interruption and restore converge. */
export async function loadDivision(
  stores: DataStores,
  division: Division,
  maps: SchemeMaps,
  list: VerseList,
): Promise<void> {
  await applyUnitRows(
    stores.text,
    division.id,
    buildUnitRows(division.id, division.scheme, division.units, maps, list),
  );
}

export async function changeDivision(
  stores: DivisionStores,
  old: Division | undefined,
  next: Division,
  manifests: readonly SourceManifest[],
  maps: SchemeMaps,
  list: VerseList,
): Promise<SourceManifest[]> {
  const built = buildUnitRows(next.id, next.scheme, next.units, maps, list);
  if (old && (old.id !== next.id || old.scheme !== next.scheme))
    throw new Error('Division identity changed');
  const affected = manifests.filter(m => !m.removed && m.division === next.id);
  const withdrawn: SourceManifest[] = [];
  const changed = !old || !sameBlocks(old.units, next.units);
  if (changed) {
    for (const manifest of affected)
      withdrawn.push(await withdraw(stores, manifest));
  } else {
    // When the file was already written in a failed run, the catalogue remains absent.
    for (const manifest of affected) {
      const row = await stores.text.read(
        'SELECT source_no FROM source WHERE source_no=?1',
        [manifest.no],
      );
      if (!row.length) withdrawn.push(manifest);
    }
  }
  if (!old || JSON.stringify(old.units) !== JSON.stringify(next.units))
    await stores.writeDivision(next);
  await applyUnitRows(stores.text, next.id, built);
  return withdrawn;
}

/** Withdraw all dependents, including explicit non-default scheme references. */
export async function changeScheme(
  stores: DivisionStores,
  scheme: string,
  old: readonly MapLine[] | undefined,
  next: readonly MapLine[],
  manifests: readonly SourceManifest[],
  divisions: readonly Division[],
  maps: SchemeMaps,
  list: VerseList,
): Promise<SourceManifest[]> {
  const affected = manifests.filter(
    m => !m.removed && m.schemes.includes(scheme),
  );
  const updated = new Map(maps);
  updated.set(scheme, next);
  const unitRows = divisions
    .filter(d => d.scheme === scheme)
    .map(d => ({
      division: d.id,
      rows: buildUnitRows(d.id, scheme, d.units, updated, list),
    }));
  const withdrawn: SourceManifest[] = [];
  for (const manifest of affected)
    withdrawn.push(await withdraw(stores, manifest));
  if (!old || JSON.stringify(old) !== JSON.stringify(next))
    await stores.writeMap(scheme, next);
  // Even an equal-input replay must finish unit rows before indexing.
  for (const {division, rows} of unitRows)
    await applyUnitRows(stores.text, division, rows);
  return withdrawn;
}
