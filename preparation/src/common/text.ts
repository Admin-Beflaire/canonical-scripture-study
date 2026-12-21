/** Shared mapping of tagged text sources: chapter objects, correspondences and word checks. */
import {compareLabels, textKey} from '@css/contracts/src/data/index.ts';
import type {MapLine} from '@css/contracts/src/data/index.ts';
import type {Mapped, Rec} from '../context.ts';
import type {Item} from '../errors.ts';
import {
  compareFields,
  compareObjects,
  fieldsWithPreserved,
  groupObjects,
  omitted,
} from '../checks/compare.ts';
import type {Fields, PreservedFields} from '../checks/compare.ts';
import {verses} from '../readers/step-tagged.ts';
import type {WordRow} from '../readers/step-tagged.ts';

/** Omit empty fields: a field without a value asserts nothing (Source Records §2.5). */
export function compact(record: Rec): Rec {
  return Object.fromEntries(
    Object.entries(record).filter(([, value]) => !omitted(value)),
  );
}

/** Significant-variant cells are source notes in their supplied order. */
const sourceNotes = (rows: readonly WordRow[]) =>
  rows.flatMap(row => (row.notes ?? []).map(b => ({t: 'src', b, by: 'STEP'})));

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
    chapters.get(chapter)!.records.push({
      form: 'verse',
      record: compact({r: label, w: words.map(word), n: sourceNotes(words)}),
    });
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

/** Match native verses and each retained word field in the source order. */
export function checkWords<T extends WordRow>(
  id: string,
  elements: readonly T[],
  stored: ReadonlyMap<string, Rec[]>,
  fields: (row: T, stored: Rec) => Fields,
  preserved?: PreservedFields,
): Item[] {
  const ordered = [...verses(elements)].map(([r, rows]) => ({
    ...rows[0],
    r,
    rows: rows as T[],
  }));
  return compareObjects(
    groupObjects(ordered, row => textKey(id, row.object)),
    stored,
    (verse, record, items) => {
      const words: unknown[] = Array.isArray(record.w) ? record.w : [];
      if (words.length !== verse.rows.length)
        items.push({
          at: verse.r,
          detail: `${words.length} words stored, ${verse.rows.length} supplied`,
        });
      compareFields(
        record,
        fieldsWithPreserved(
          record,
          [
            ['r', verse.r],
            ['w', words],
            ['n', sourceNotes(verse.rows)],
          ],
          preserved,
        ),
        verse.r,
        items,
      );
      for (let i = 0; i < Math.min(words.length, verse.rows.length); i++) {
        const word = words[i];
        const at = `${verse.r}.${i}`;
        if (!word || typeof word !== 'object' || Array.isArray(word)) {
          items.push({at, detail: 'Stored word is not a record'});
          continue;
        }
        const actual = word as Rec;
        compareFields(
          actual,
          fieldsWithPreserved(
            actual,
            fields(verse.rows[i], actual),
            preserved,
            'ref',
          ),
          at,
          items,
        );
      }
    },
  );
}
