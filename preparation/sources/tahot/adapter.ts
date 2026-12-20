/** TAHOT adapter: see spec.md in this directory. */
import type {Adapter, Rec} from '../../src/context.ts';
import {
  checkWords,
  compact,
  correspondences,
  textObjects,
} from '../../src/common/text.ts';
import {NRSVA} from '../../src/common/nrsva.ts';
import {readTagged, requireEmpty} from '../../src/readers/step-tagged.ts';
import type {WordRow} from '../../src/readers/step-tagged.ts';

const STRONG = /^[HG]\d{4}[A-Za-z]?$/;
/** Text-type letters outside brackets; X marks LXX-based text reconstructed in BHS or BHK. */
const outer = (type: string) => type.replace(/\([^)]*\)/g, '');

/** dStrongs cell → supplied identifiers in cell order, without root braces or `+`. */
export const strongs = (cell: string) =>
  cell
    .split(/[/\\]/)
    .map(tag => tag.trim().replace(/[{}+]/g, ''))
    .filter(tag => STRONG.test(tag))
    .map(tag => `strong:${tag}`);

/** The root lemma of the expanded tags: the form of the first `{tag=form=…}`. */
const rootLemma = (cell: string) =>
  /\{[HG]\d{4}[A-Za-z]?=([^=}]+)=/.exec(cell)?.[1];

function word(row: WordRow): Rec {
  requireEmpty(row, 11);
  const [
    hebrew,
    translit,
    translation,
    dstrongs,
    grammar,
    meaning,
    spelling,
    root,
    alt,
    conjoin,
    expanded,
  ] = row.cells;
  return compact({
    t: hebrew,
    lem: rootLemma(expanded),
    l: strongs(dstrongs),
    m: grammar && `morph-heb:${grammar}`,
    g: translation,
    rc: outer(row.type).includes('X') ? 1 : undefined,
    ref: /[([{]/.test(row.ref) ? row.ref : undefined,
    type: row.type,
    tr: translit,
    mv: meaning,
    sv: spelling,
    root,
    alt,
    conj: conjoin,
    tags: expanded,
  });
}

/** STEP supplies Psalm headings even where NRSVA has no verse zero. Keep them native-only. */
function reader(label: string): string | null {
  const match = /^Ps\.(\d+)\.0$/.exec(label);
  return match &&
    NRSVA.Ps.some(
      ([chapter, verses]) => chapter === match[1] && !verses.includes('0'),
    )
    ? null
    : label;
}

export const adapter: Adapter = {
  read: inputs =>
    [...inputs].flatMap(([name, bytes]) =>
      readTagged(name, bytes, 'Eng (Heb) Ref & Type'),
    ),
  map: elements => textObjects('tahot', elements as WordRow[], word),
  check: (elements, stored) =>
    checkWords(elements, stored, row => row.cells[0]),
  correspondences: elements =>
    correspondences(elements as WordRow[], 'STEP', reader),
};
