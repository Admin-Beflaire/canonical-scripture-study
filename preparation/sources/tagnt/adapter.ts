/** TAGNT adapter: see spec.md in this directory. */
import type {Adapter, Rec} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {
  checkWords,
  compact,
  correspondences,
  textObjects,
} from '../../src/common/text.ts';
import {
  readTagged,
  requireEmpty,
  TAGNT_HEADER,
} from '../../src/readers/step-tagged.ts';
import type {WordRow} from '../../src/readers/step-tagged.ts';

/** The eight editions of the amalgamated text, in the file's order; `cite.w` names them. */
export const EDITIONS = [
  'NA28',
  'NA27',
  'Tyn',
  'SBL',
  'WH',
  'Treg',
  'TR',
  'Byz',
];
const SIGLUM = /^(?:[A-Z][A-Za-z0-9]*|\d{2,})\*?$/;
const DISPLACEMENT = /^(?:[«»]\d+(?:\.\d+)*)*$/;
const CELL = /^(.*) \(([^()]*)\)$/;
const ANALYSIS = /^([GH]\d{4,5}[A-Za-z]?)=(\S+)$/;

/** `Greek (translit)` → surface text and transliteration, split at the last bracket. */
function greek(row: WordRow): [string, string] {
  const match = CELL.exec(row.cells[0].trim());
  if (!match)
    throw new OpError('spec', 'Greek cell without transliteration', [
      {at: row.at, detail: row.r},
    ]);
  return [match[1], match[2]];
}

/** `G1722=PREP` or crasis `G2532=CONJ + G1473=P-1NS` → identifiers and joined morphology. */
function analysis(row: WordRow): {l: string[]; m?: string} {
  const parts = row.cells[2]
    .split(' + ')
    .map(part => part.trim())
    .filter(Boolean);
  const matched = parts.map(part => ANALYSIS.exec(part));
  if (matched.some(m => !m))
    throw new OpError('spec', 'dStrongs = Grammar cell outside the layout', [
      {at: row.at, detail: row.r},
    ]);
  return {
    l: matched.map(m => `strong:${m![1]}`),
    m: matched.length
      ? `morph-grk:${matched.map(m => m![2]).join('+')}`
      : undefined,
  };
}

/**
 * Witness names of the editions cell without displacement notes such as
 * `TR«4`, as explicit `w`. An unqualified reading would mean every
 * declared witness, not merely the eight editions.
 */
function witnesses(row: WordRow): string[] {
  const cell = row.cells[4];
  if (!cell.trim())
    throw new OpError('spec', 'Missing witness membership', [
      {at: row.at, detail: row.r},
    ]);
  const names = cell.split('+').map(part => {
    const token = part.trim();
    const name = token.split(/[«»]/, 1)[0];
    if (!SIGLUM.test(name) || !DISPLACEMENT.test(token.slice(name.length)))
      throw new OpError('spec', 'Malformed witness siglum or displacement', [
        {at: row.at, detail: token},
      ]);
    return name;
  });
  if (new Set(names).size !== names.length)
    throw new OpError('spec', 'Duplicate witness membership', [
      {at: row.at, detail: row.r},
    ]);
  return names;
}

/** The per-input Editions declaration supplies identities even at zero attestation. */
function declared(
  lines: readonly string[],
  name: string,
  inventory: Set<string>,
) {
  for (const line of lines) {
    const [label, value, ...trailing] = line.split('\t');
    if (label !== 'Editions') continue;
    if (!value || trailing.some(field => field.trim()))
      throw new OpError('spec', 'Malformed Editions declaration', [
        {at: name, detail: 'columns'},
      ]);
    for (const part of value.split(';')) {
      const siglum = /^\s*([^=\s]+)(?==|\s|$)/.exec(part)?.[1];
      if (!siglum || !SIGLUM.test(siglum))
        throw new OpError('spec', 'Malformed Editions declaration', [
          {at: name, detail: 'siglum'},
        ]);
      inventory.add(siglum);
    }
  }
}

type GreekRow = WordRow & {attests: string[]};

function word(row: GreekRow): Rec {
  requireEmpty(row, 13);
  const [
    ,
    ,
    ,
    dictionary,
    editions,
    meaning,
    spelling,
    ,
    sub,
    conjoin,
    simple,
    alt,
    notes,
  ] = row.cells;
  const [t, tr] = greek(row);
  const eq = dictionary.indexOf('=');
  return compact({
    t,
    lem: eq < 0 ? dictionary : dictionary.slice(0, eq),
    ...analysis(row),
    g: eq < 0 ? undefined : dictionary.slice(eq + 1),
    w: row.attests,
    ref: /[([{]/.test(row.ref) ? row.ref : undefined,
    type: row.type,
    tr,
    ed: /[«»]/.test(editions) ? editions : undefined,
    mv: meaning,
    sv: spelling,
    sub,
    conj: conjoin,
    ss: simple,
    alt,
    nt: notes.trim(),
  });
}

function fields(row: GreekRow, actual: Rec, inventory: readonly string[]) {
  requireEmpty(row, 13);
  const [t, tr] = greek(row);
  const {l, m} = analysis(row);
  const dictionary = row.cells[3];
  const eq = dictionary.indexOf('=');
  const editions = row.cells[4];
  const all =
    row.attests.length === inventory.length &&
    inventory.every(w => row.attests.includes(w));
  return [
    ['t', t],
    ['lem', eq < 0 ? dictionary : dictionary.slice(0, eq)],
    ['l', l],
    ['m', m],
    ['g', eq < 0 ? undefined : dictionary.slice(eq + 1)],
    ['w', all && actual.w === undefined ? undefined : row.attests],
    ['ref', /[([{]/.test(row.ref) ? row.ref : undefined],
    ['type', row.type],
    ['tr', tr],
    ['ed', /[«»]/.test(editions) ? editions : undefined],
    ['mv', row.cells[5]],
    ['sv', row.cells[6]],
    ['sub', row.cells[8]],
    ['conj', row.cells[9]],
    ['ss', row.cells[10]],
    ['alt', row.cells[11]],
    ['nt', row.cells[12].trim()],
  ] as const;
}

export const adapter: Adapter = {
  read: (inputs, inventory = new Set()) =>
    [...inputs].flatMap(([name, bytes]) =>
      readTagged(name, bytes, TAGNT_HEADER, lines =>
        declared(lines, name, inventory),
      ).map(row => {
        const attests = witnesses(row);
        for (const siglum of attests) inventory.add(siglum);
        return Object.assign(row, {attests});
      }),
    ),
  map: elements =>
    textObjects('tagnt', elements as GreekRow[], row => word(row as GreekRow)),
  check(elements, stored, options) {
    const inventory = Object.keys(options?.witnesses ?? {});
    return checkWords(
      'tagnt',
      elements as GreekRow[],
      stored,
      (row, actual) => fields(row, actual, inventory),
      options?.preserved,
    );
  },
  correspondences: elements => correspondences(elements as WordRow[], 'STEP'),
};
