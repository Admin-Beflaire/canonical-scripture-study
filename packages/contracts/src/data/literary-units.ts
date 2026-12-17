import {
  intervalLabels,
  createIntervalResolver,
  schemeLines,
} from './reference-intervals.ts';
import type {SchemeMaps} from './reference-intervals.ts';
import {nativeLabels} from './scheme-map.ts';
import type {VerseList} from './scheme-map.ts';
import {packed} from './index-rows.ts';
import type {LiteraryUnitRow} from './index-rows.ts';

export type Range = [from: string, to: string];
export interface Unit {
  u: string;
  name: string;
  r: Range[];
  sub?: {name: string; r: Range[]; by: string; alt?: string}[];
  links?: {u: string; name: string; by: string}[];
  by: string;
}

/** Rows owned by the division, independent of any currently loaded text. */
export function buildUnitRows(
  division: string,
  scheme: string,
  units: readonly Unit[],
  maps: SchemeMaps,
  list: VerseList,
): LiteraryUnitRow[] {
  const resolve = createIntervalResolver(maps, list);
  const labels = nativeLabels(schemeLines(scheme, maps), list);
  const index = new Map(labels.map((label, i) => [label, i]));
  const bounds = ([from, to]: Range): [number, number] => {
    const low = index.get(from);
    const high = index.get(to);
    if (low === undefined || high === undefined || low > high)
      throw new Error('Invalid unit range');
    return [low, high];
  };
  const byKey = new Map<string, Unit>();
  let last = -1;
  for (const unit of units) {
    if (
      !unit.r.length ||
      unit.u !== division + ':' + unit.r[0][0] ||
      byKey.has(unit.u)
    )
      throw new Error('Invalid unit key');
    const [first, end] = bounds(unit.r[0]);
    if (first <= last) throw new Error('Overlapping or unordered blocks');
    let high = end;
    for (const range of unit.r.slice(1)) {
      const [low, next] = bounds(range);
      if (low !== high + 1) throw new Error('Discontinuous block');
      high = next;
    }
    for (const sub of unit.sub ?? [])
      for (const range of sub.r) {
        const [low, end] = bounds(range);
        if (low < first || end > high)
          throw new Error('Subunit outside its block');
      }
    last = high;
    byKey.set(unit.u, unit);
  }
  return units.map(unit => ({
    unit: unit.u,
    name: unit.name,
    r: packed(unit.r),
    sub: unit.sub ? packed(unit.sub) : null,
    links: unit.links
      ? packed(
          unit.links.map(link => {
            const target = byKey.get(link.u);
            if (!target) throw new Error('Missing target literary block');
            return {
              ...link,
              refs: target.r.flatMap(range =>
                resolve(range, scheme).map(intervalLabels),
              ),
            };
          }),
        )
      : null,
    by: unit.by,
  }));
}

export function sameBlocks(a: readonly Unit[], b: readonly Unit[]): boolean {
  const shape = (units: readonly Unit[]) => units.map(({u, r}) => [u, r]);
  return JSON.stringify(shape(a)) === JSON.stringify(shape(b));
}
