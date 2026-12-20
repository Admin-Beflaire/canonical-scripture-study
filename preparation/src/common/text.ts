/** Shared mapping of tagged text sources: chapter objects, correspondences and word checks. */
import {compareLabels, textKey} from '@css/contracts/src/data/index.ts';
import type {MapLine} from '@css/contracts/src/data/index.ts';
import type {Element, Mapped, Rec} from '../context.ts';
import type {Item} from '../errors.ts';
import {compareCounts} from '../checks/compare.ts';
import {verses} from '../readers/step-tagged.ts';
import type {WordRow} from '../readers/step-tagged.ts';

/** Omit empty fields: a field without a value asserts nothing (Source Records §2.5). */
export function compact(record: Rec): Rec {
  return Object.fromEntries(
    Object.entries(record).filter(
      ([, value]) =>
        value !== undefined &&
        value !== '' &&
        !(Array.isArray(value) && !value.length),
    ),
  );
}

/** One object per native chapter, verse records in native order. */
export function textObjects(
  id: string,
  rows: readonly WordRow[],
  word: (row: WordRow) => Rec,
): Mapped[] {
  const chapters = new Map<string, Mapped>();
  for (const [label, words] of verses(rows)) {
    const chapter = label.slice(0, label.lastIndexOf('.'));
    if (!chapters.has(chapter))
      chapters.set(chapter, {key: textKey(id, chapter), records: []});
    chapters
      .get(chapter)!
      .records.push({form: 'verse', record: {r: label, w: words.map(word)}});
  }
  return [...chapters.values()];
}

/**
 * The verse correspondences the source supplies, as map lines: for every NRSV
 * verse that receives a native verse other than its own label, a line for each
 * native verse or fragment it receives, so the reader verse's lines are complete.
 * A native verse whose words go to several NRSV verses is split into fragments.
 */
export function correspondences(
  rows: readonly WordRow[],
  by: string,
  reader: (label: string) => string | null = label => label,
): MapLine[] {
  const contributions: {
    n: string;
    r: string;
    i?: number;
    nw?: [number, number];
  }[] = [];
  for (const [n, words] of verses(rows)) {
    const runs: {r: string; from: number; to: number}[] = [];
    words.forEach((row, index) => {
      const last = runs.at(-1);
      if (last?.r === row.eng) last.to = index + 1;
      else runs.push({r: row.eng, from: index, to: index + 1});
    });
    runs.forEach((run, k) =>
      contributions.push(
        runs.length > 1
          ? {n, r: run.r, i: k + 1, nw: [run.from, run.to]}
          : {n, r: run.r},
      ),
    );
  }
  const differing = new Set(
    contributions.filter(c => c.n !== c.r || c.i !== undefined).map(c => c.r),
  );
  return contributions
    .filter(c => differing.has(c.r) || reader(c.r) === null)
    .map(c => ({
      n: c.n,
      ...(c.i === undefined ? {} : {i: c.i, nw: c.nw}),
      r: reader(c.r),
      by,
    }))
    .sort(
      (a, b) =>
        compareLabels(a.r ?? a.n, b.r ?? b.n) ||
        compareLabels(a.n, b.n) ||
        (a.i ?? 0) - (b.i ?? 0),
    );
}

/** Words per verse and each word's surface text, from the input rows against the stored records. */
export function checkWords(
  elements: readonly Element[],
  stored: ReadonlyMap<string, Rec[]>,
  surface: (row: WordRow) => string,
): Item[] {
  const rows = elements as WordRow[];
  const expected = new Map<string, number>();
  const words = new Map<string, Rec[]>();
  for (const list of stored.values())
    for (const record of list)
      if (record.k === undefined)
        words.set(String(record.r), (record.w ?? []) as Rec[]);
  const items: Item[] = [];
  for (const [label, list] of verses(rows)) {
    expected.set(label, list.length);
    list.forEach((row, i) => {
      const word = words.get(label)?.[i];
      // Match compact()'s representation; do not treat a stored empty string as absent.
      const expectedSurface = surface(row);
      if (
        word &&
        word.t !== (expectedSurface === '' ? undefined : expectedSurface)
      )
        items.push({
          at: `${label}.${i}`,
          detail: `stored word differs from ${row.at}`,
        });
    });
  }
  const counted = new Map(
    [...words].map(([label, list]) => [label, list.length]),
  );
  return [...compareCounts('words', expected, counted), ...items];
}
