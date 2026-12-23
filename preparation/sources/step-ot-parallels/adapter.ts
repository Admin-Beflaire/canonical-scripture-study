/** STEPBible OT Parallels adapter: see spec.md in this directory. */
import {labelText, pairAdapter} from '../../src/common/pairs.ts';
import type {Pair} from '../../src/common/pairs.ts';
import {stepPassages, stepRows} from '../../src/readers/step-pairs.ts';

/** Two overlapping ranges written as one. */
const MISPRINTS = {'2Chr.11:5-13-17': '2Chr.11:5-17'};

function read(inputs: ReadonlyMap<string, Uint8Array>): Pair[] {
  // The first cell is a heading, often that of the ESV: it is not read.
  return stepRows(inputs).flatMap(({at, cells: [, left, right]}) => {
    const pairs = new Map<string, Pair>();
    for (const a of stepPassages(left, at))
      for (const b of stepPassages(right, at, MISPRINTS)) {
        const id = `${labelText(a.n)}~${labelText(b.n)}`;
        // One row names the same passage twice.
        if (pairs.has(id)) continue;
        const object = labelText(a.n).split('.')[0];
        pairs.set(id, {object, at, id, a, b, by: 'STEP'});
      }
    return [...pairs.values()];
  });
}

export const adapter = pairAdapter('step-ot-parallels', read);
