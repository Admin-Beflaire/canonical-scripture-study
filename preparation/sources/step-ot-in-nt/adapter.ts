/** STEPBible OT in NT adapter: see spec.md in this directory. */
import type {Reference} from '@css/contracts/src/data/index.ts';
import {labelText, pairAdapter} from '../../src/common/pairs.ts';
import type {Pair} from '../../src/common/pairs.ts';
import {stepPassages, stepRows} from '../../src/readers/step-pairs.ts';

/** Pairs whose Old Testament verse has its Hebrew number, unlike the rest of the list. */
const HEBREW: ReadonlySet<string> = new Set([
  'John.17:12<Ps.41:10',
  'John.19:24<Ps.22:19',
  'Acts.17:31<Ps.9:9',
  '1Tim.6:7<Eccl.5:14',
  '1Tim.6:7<Ps.49:18',
  'Heb.10:27-28<Isa.64:1',
  'Heb.11:11-14<Ps.39:13',
  '1Pet.5:7<Ps.55:23',
  'Rev.14:8<Dan.4:27',
  'Rev.14:10-11<Ps.75:9',
]);
/** A pair that names the wrong book, with the verse it means. */
const MISPRINTS: Readonly<Record<string, string>> = {
  'Luke.11:30-31<2Kgs.10:1': '1Kgs.10.1',
};

/** The Old Testament passage of a pair, with a note where its label is corrected. */
function used(cell: string, {s, n}: Reference): Pick<Pair, 'b' | 'note'> {
  const pair = `${cell}<${s}`;
  if (HEBREW.has(pair)) return {b: {s, n: `heb-mt:${labelText(n)}`}};
  if (Object.hasOwn(MISPRINTS, pair))
    return {
      b: {s, n: MISPRINTS[pair]},
      note: `The list has ${s}, a misprint.`,
    };
  return {b: {s, n}};
}

function read(inputs: ReadonlyMap<string, Uint8Array>): Pair[] {
  // The third cell is ESV wording: it is not read into any element or message.
  return stepRows(inputs).flatMap(({at, cells: [nt, ot]}) => {
    const pairs = new Map<string, Pair>();
    for (const a of stepPassages(nt, at))
      for (const passage of stepPassages(ot, at)) {
        const {b, note} = used(nt, passage);
        const id = `${labelText(a.n)}~${labelText(b.n)}`;
        // A row can name a verse twice, alone and within a list of verses.
        if (pairs.has(id)) continue;
        const object = labelText(a.n).split('.')[0];
        pairs.set(id, {object, at, id, a, b, by: 'STEP', note});
      }
    return [...pairs.values()];
  });
}

export const adapter = pairAdapter('step-ot-in-nt', read);
