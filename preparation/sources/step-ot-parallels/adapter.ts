/** STEPBible OT Parallels adapter: see spec.md in this directory. */
import {labelText, pairAdapter, verseRange} from '../../src/common/pairs.ts';
import type {Pair} from '../../src/common/pairs.ts';
import {stepPassages, stepRows} from '../../src/readers/step-pairs.ts';

/** Two overlapping ranges written as one. */
const MISPRINTS = {'2Chr.11:5-13-17': '2Chr.11:5-17'};

/** Parallels that the table lacks: long passages with the same wording, found by comparing the Hebrew text. */
const ADDED: readonly (readonly [string, string])[] = [
  ['Gen.25.1-Gen.25.4', '1Chr.1.32-1Chr.1.33'],
  ['Gen.25.13-Gen.25.16', '1Chr.1.29-1Chr.1.31'],
  ['Gen.36.10-Gen.36.14', '1Chr.1.35-1Chr.1.37'],
  ['Gen.36.20-Gen.36.28', '1Chr.1.38-1Chr.1.42'],
  ['Gen.46.9-Gen.46.11', 'Exod.6.14-Exod.6.16'],
  ['Exod.20.1-Exod.20.3', 'Deut.5.6-Deut.5.7'],
  ['Exod.25.1-Exod.25.9', 'Exod.35.4-Exod.35.9'],
  ['Exod.26.1-Exod.26.37', 'Exod.36.8-Exod.36.38'],
  ['Exod.27.1-Exod.27.8', 'Exod.38.1-Exod.38.7'],
  ['Exod.27.9-Exod.27.19', 'Exod.38.9-Exod.38.20'],
  ['Exod.27.20-Exod.27.21', 'Lev.24.1-Lev.24.4'],
  ['Exod.28.6-Exod.28.43', 'Exod.39.2-Exod.39.31'],
  ['Exod.29.1-Exod.29.37', 'Lev.8.1-Lev.8.36'],
  ['Exod.29.38-Exod.29.42', 'Num.28.3-Num.28.8'],
  ['Exod.30.1-Exod.30.5', 'Exod.37.25-Exod.37.28'],
  ['Exod.31.1-Exod.31.6', 'Exod.35.30-Exod.35.35'],
  ['Exod.31.7-Exod.31.11', 'Exod.35.10-Exod.35.19'],
  ['Exod.32.7-Exod.32.10', 'Deut.9.12-Deut.9.14'],
  ['Exod.34.1-Exod.34.4', 'Deut.10.1-Deut.10.3'],
  ['Lev.23.5-Lev.23.8', 'Num.28.16-Num.28.25'],
  ['Num.21.21-Num.21.24', 'Judg.11.19-Judg.11.21'],
  ['Num.21.33-Num.21.35', 'Deut.3.1-Deut.3.3'],
  ['Num.27.1-Num.27.7', 'Josh.17.3-Josh.17.4'],
  ['Num.34.3-Num.34.5', 'Josh.15.2-Josh.15.4'],
  ['Josh.15.13-Josh.15.19', 'Judg.1.10-Judg.1.15'],
  ['Josh.15.63', 'Judg.1.21'],
  ['Josh.16.10', 'Judg.1.29'],
  ['Josh.17.11-Josh.17.13', 'Judg.1.27-Judg.1.28'],
  ['Josh.21.10-Josh.21.16', '1Chr.6.54-1Chr.6.59'],
  ['Josh.24.28-Josh.24.31', 'Judg.2.6-Judg.2.9'],
  ['2Sam.3.2-2Sam.3.5', '1Chr.3.1-1Chr.3.4'],
  ['2Sam.21.18-2Sam.21.22', '1Chr.20.4-1Chr.20.8'],
  ['1Kgs.22.19-1Kgs.22.35', '2Chr.18.18-2Chr.18.34'],
  ['2Kgs.16.5', 'Isa.7.1'],
  ['1Chr.8.28-1Chr.8.38', '1Chr.9.34-1Chr.9.44'],
  ['1Chr.9.10-1Chr.9.17', 'Neh.11.10-Neh.11.19'],
  ['Ps.31.1-Ps.31.3', 'Ps.71.1-Ps.71.3'],
  ['Ps.40.13-Ps.40.17', 'Ps.70.1-Ps.70.5'],
  ['Prov.6.10-Prov.6.11', 'Prov.24.33-Prov.24.34'],
  ['Isa.16.6-Isa.16.10', 'Jer.48.29-Jer.48.33'],
  ['Isa.35.10', 'Isa.51.11'],
  ['Jer.6.22-Jer.6.24', 'Jer.50.41-Jer.50.43'],
  ['Jer.7.30-Jer.7.33', 'Jer.19.5-Jer.19.7'],
  ['Jer.15.13-Jer.15.14', 'Jer.17.3-Jer.17.4'],
  ['Jer.16.14-Jer.16.15', 'Jer.23.7-Jer.23.8'],
  ['Jer.23.5-Jer.23.6', 'Jer.33.15-Jer.33.16'],
  ['Jer.23.19-Jer.23.20', 'Jer.30.23-Jer.30.24'],
  ['Jer.26.18', 'Mic.3.12'],
  ['Jer.30.10-Jer.30.11', 'Jer.46.27-Jer.46.28'],
  ['Jer.39.1-Jer.39.10', 'Jer.52.4-Jer.52.16'],
  ['Jer.49.9-Jer.49.10', 'Obad.1.5-Obad.1.6'],
  ['Ezek.18.21-Ezek.18.30', 'Ezek.33.10-Ezek.33.20'],
];

const added = (): Pair[] =>
  ADDED.map(pair => {
    const [a, b] = pair.map(s => {
      const [from, to = from] = s.split('-');
      return {s, n: verseRange(from, to, s)};
    });
    const id = pair.join('~');
    return {object: pair[0].split('.')[0], at: id, id, a, b, by: 'CSS'};
  });

function read(inputs: ReadonlyMap<string, Uint8Array>): Pair[] {
  // The first cell is a heading, often that of the ESV: it is not read.
  const supplied = stepRows(inputs).flatMap(({at, cells: [, left, right]}) => {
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
  return [...supplied, ...added()];
}

export const adapter = pairAdapter('step-ot-parallels', read);
