/** TAHOT adapter: see spec.md in this directory. */
import type {Adapter, Rec} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {
  checkWords,
  compact,
  correspondences,
  textObjects,
} from '../../src/common/text.ts';
import {NRSVA} from '../../src/common/nrsva.ts';
import {
  readTagged,
  requireEmpty,
  TAHOT_HEADER,
} from '../../src/readers/step-tagged.ts';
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

/**
 * Dictionary forms STEP gives to the wrong word, as [tag, supplied, right]:
 * "great" under "heap", "consecration" under "to test", "left" under "right",
 * Aramaic "son" under the Hebrew word, "to kindle" under "to go up" and "to
 * weave" under "to cover". The tags themselves are right. The marks stand in
 * the order of the file, dagesh and shin dot before the vowel.
 */
const FORMS: readonly (readonly [RegExp, string, string])[] = [
  [/^H1419[AK]$/, 'גַּל', 'גָּדוֹל'],
  [/^H5145[GHI]$/, 'נָסָה', 'נֵ֫זֶר'],
  [/^H8042[GH]$/, 'יְמָנִי', 'שְׂמָאלִי'],
  [/^H1247[GHIJ]$/, 'בֵּן', 'בַּר'],
  [/^H5400$/, 'שָׂלַק', 'נָשַׂק'],
  [/^H5526F$/, 'שָׂכַךְ', 'סָכַךְ'],
];

/** The expanded tags with the wrong dictionary forms repaired. */
const repaired = (cell: string) =>
  cell.replace(
    /\{([HG]\d{4}[A-Za-z]?)=([^=}]+)=/g,
    (whole, tag: string, form: string) => {
      const right = FORMS.find(([of, wrong]) => of.test(tag) && form === wrong);
      return right ? `{${tag}=${right[2]}=` : whole;
    },
  );

/** The root lemma of the expanded tags: the form of the first `{tag=form=…}`. */
const rootLemma = (cell: string) =>
  /\{[HG]\d{4}[A-Za-z]?=([^=}]+)=/.exec(cell)?.[1];

const SEGMENT =
  /^(\s*)(\{?[HG]\d{4}[A-Za-z]?(?:#\d+)?=[^=]*=)(.*?)(\}?\+?)(\s*)$/;
const MARKERS = new Set([
  'link',
  'separate',
  'verseEnd',
  'para',
  'section',
  '[Obj.]',
  '¿',
  'emph.',
]);
const GLOSS = /^[A-Za-z0-9 _;|()',.?!\-[\]&’]+$/;
const SENSE = /^(?::?[^:»]+»)?[^:»]+:\d+_.+$/;
const IDENTITY =
  /^(?:[^@»]+@+)+[1-3]?[A-Z][a-z]{1,2}\.\d+\.\d+[a-z]?(?:-[-\w.]*)?$/;

/** Drop translation payloads while retaining each supplied tag delimiter and identity. */
function retainedTags(cell: string, at: string): string {
  return cell
    .split(/([/\\])/)
    .map((segment, i) => {
      if (i % 2 || !segment.trim()) return segment;
      const match = SEGMENT.exec(segment);
      if (match) {
        const [, space, tag, payload, end, trailing] = match;
        if (tag.startsWith('{') === end.startsWith('}')) {
          const identity = payload.slice(payload.indexOf('»') + 1);
          if (MARKERS.has(payload)) return segment;
          if (IDENTITY.test(identity))
            return space + tag + identity + end + trailing;
          if (
            !payload ||
            (!payload.includes('@') &&
              (GLOSS.test(payload) || SENSE.test(payload)))
          )
            return space + tag + end + trailing;
        }
      }
      throw new OpError('spec', 'Unclassified Expanded Strong tag', [
        {at, detail: segment},
      ]);
    })
    .join('');
}

function word(row: WordRow): Rec {
  requireEmpty(row, 11);
  const [
    hebrew,
    translit,
    ,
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
    lem: rootLemma(repaired(expanded)),
    l: strongs(dstrongs),
    m: grammar && `morph-heb:${grammar}`,
    rc: outer(row.type).includes('X') ? 1 : undefined,
    ref: row.ref,
    type: row.type,
    tr: translit,
    mv: meaning,
    sv: spelling,
    root,
    alt,
    conj: conjoin,
    tags: retainedTags(repaired(expanded), row.at),
  });
}

/** The retained comparisons use the input cells, not the mapped word. */
const fields = (row: WordRow) => {
  requireEmpty(row, 11);
  const [t, tr, , tags, m, mv, sv, root, alt, conj, expanded] = row.cells;
  return [
    ['t', t],
    ['lem', rootLemma(repaired(expanded))],
    ['l', strongs(tags)],
    ['m', m && `morph-heb:${m}`],
    ['rc', outer(row.type).includes('X') ? 1 : undefined],
    ['ref', row.ref],
    ['type', row.type],
    ['tr', tr],
    ['mv', mv],
    ['sv', sv],
    ['root', root],
    ['alt', alt],
    ['conj', conj],
    ['tags', retainedTags(repaired(expanded), row.at)],
  ] as const;
};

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
      readTagged(name, bytes, TAHOT_HEADER),
    ),
  map: elements => textObjects('tahot', elements as WordRow[], word),
  check: (elements, stored, options) =>
    checkWords(
      'tahot',
      elements as WordRow[],
      stored,
      fields,
      options?.preserved,
    ),
  correspondences: elements =>
    correspondences(elements as WordRow[], 'STEP', reader),
};
