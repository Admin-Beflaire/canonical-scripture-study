/** TAGNT adapter: see spec.md in this directory. */
import type {Adapter, Rec} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {
  checkWords,
  compact,
  correspondences,
  textObjects,
} from '../../src/common/text.ts';
import {readTagged, requireEmpty} from '../../src/readers/step-tagged.ts';
import type {WordRow} from '../../src/readers/step-tagged.ts';
import source from './source.json' with {type: 'json'};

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
const SIGLA = Object.keys(source.cite.w);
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
 * `TR«4`, as `w`; omitted when they are exactly the eight editions. Every
 * siglum must be declared in `cite.w`.
 */
function witnesses(
  row: WordRow,
  declared: readonly string[],
): string[] | undefined {
  const names = row.cells[4]
    .split('+')
    .map(part => part.split(/[«»]/)[0].trim())
    .filter(Boolean);
  for (const name of names)
    if (!declared.includes(name))
      throw new OpError('spec', 'Undeclared witness siglum', [
        {at: row.at, detail: name},
      ]);
  const all =
    names.length === EDITIONS.length &&
    EDITIONS.every(name => names.includes(name));
  return all ? undefined : names;
}

function word(row: WordRow): Rec {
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
    w: witnesses(row, SIGLA),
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

export const adapter: Adapter = {
  read: inputs =>
    [...inputs].flatMap(([name, bytes]) =>
      readTagged(name, bytes, 'Word & Type'),
    ),
  map: elements => textObjects('tagnt', elements as WordRow[], word),
  check: (elements, stored) =>
    checkWords(elements, stored, row => greek(row as WordRow)[0]),
  correspondences: elements => correspondences(elements as WordRow[], 'STEP'),
};
