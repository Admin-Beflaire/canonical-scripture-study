/**
 * Reader and mapping of STEP's full morphology code expansions (TEHMC, TEGMC):
 * one element per `$` record of four lines, one article per supplied code, and
 * one article for each explanatory section.
 */
import {articleKey} from '@css/contracts/src/data/index.ts';
import type {Adapter, Element, Mapped, Rec} from '../context.ts';
import {OpError} from '../errors.ts';
import {
  compareFields,
  compareObjects,
  fieldsWithPreserved,
  groupObjects,
} from '../checks/compare.ts';
import type {Fields} from '../checks/compare.ts';
import {text} from '../common/keys.ts';
import {compact} from '../common/text.ts';

const CODE = /^[A-Za-z][A-Za-z0-9-]*$/;
/** Starts the one TEGMC expansion left in the provider's working layout, inside the record before it. */
const WORKING = '\fV-PMO-3P';

interface Code extends Element {
  code: string;
  /** Elements, name, explanation and example; empty where left out. */
  lines: [string, string, string, string];
}

/**
 * Names that contradict their own code, as [supplied, right] per element. The
 * accusative also carries the explanation and example of a dative: left out.
 */
const REPAIRS: Readonly<
  Record<string, {el: [string, string][]; h: string; alone?: true}>
> = {
  'V-PEP-ASM': {
    el: [
      ['Voice=Active', 'Voice=Middle or Passive'],
      ['Case=Dative', 'Case=Accusative'],
    ],
    h: 'Verb Present Middle or Passive Participle Accusative Singular Masculine',
    alone: true,
  },
  'V-RMM-2P': {
    el: [['Mood=Indicative', 'Mood=Imperative']],
    h: 'Verb Perfect Middle Imperative 2nd Plural',
  },
  'V-RMM-2S': {
    el: [['Mood=Indicative', 'Mood=Imperative']],
    h: 'Verb Perfect Middle Imperative 2nd Singular',
  },
};

/**
 * The name of a form without what the provider derives from it: what a stem
 * does, and the time and plain indicative of a Hebrew form. A mood that the
 * code itself tells apart, such as the jussive, stays.
 */
const plainName = (name: string) =>
  name
    .replace(/^"(.*)"$/, '$1')
    .replace(
      / \((?:Simple|Causative\/declarative|Intensive\/resultive\/transtive)(?:, (?:Active|Passive|Reflexive\/iterative))?\)/,
      '',
    )
    .replace(/ \((?:Past|Future)\/present Indicative\)/, '')
    .replace(/\((?:Past|Future)\/present /, '(');

/** The four lines with the name made plain and an element that contradicts the code repaired. */
function repaired(
  code: string,
  lines: Code['lines'],
  at: string,
): Code['lines'] {
  const [el, h, b, ex] = lines;
  const repair = Object.hasOwn(REPAIRS, code) ? REPAIRS[code] : undefined;
  if (!repair) return [el, plainName(h), b, ex];
  const right = repair.el.reduce((text, [wrong, good]) => {
    if (!text.includes(wrong))
      throw new OpError('spec', 'Repaired morphology record has changed', [
        {at, detail: `${code}: ${wrong}`},
      ]);
    return text.replace(wrong, good);
  }, el);
  return repair.alone ? [right, repair.h, '', ''] : [right, repair.h, b, ex];
}

/** An explanatory section, whole and as supplied. */
interface Section extends Element {
  /** The last part of its identifier. */
  part: string;
  title: string;
  body: string;
}

const BRIEF = 'BRIEF LEXICAL MORPHOLOGY CODES';
const FULL = 'FULL MORPHOLOGY CODES';
const ELEMENTS = 'THE ELEMENTS OF MORPHOLOGY';

const isSection = (row: Section | Code): row is Section => 'part' in row;

const heading = (lines: readonly string[], title: string) =>
  lines.findIndex(line => line.trim() === `${title}:`);

/** The lines after a ruled heading, up to `end`; they must contain `marker`. */
function explanation(
  lines: readonly string[],
  [part, title, under]: [part: string, title: string, under: string],
  [end, marker]: [end: number, marker: RegExp],
  name: string,
): Section {
  const start = heading(lines, under);
  const body = lines
    .slice(start + 2, end)
    .map(line => line.trimEnd())
    .join('\n')
    .trim();
  if (start < 0 || !/^=+$/.test(lines[start + 1]) || !marker.test(body))
    throw new OpError('spec', 'No declared explanatory section', [
      {at: name, detail: title},
    ]);
  return {object: 'notes', at: `${name}:${start + 1}`, part, title, body};
}

function record(lines: readonly string[], at: string): Code {
  const cells = lines.map(line => line.split('\t'));
  const code = cells[0]?.[0] ?? '';
  if (
    lines.length !== 4 ||
    !CODE.test(code) ||
    cells.some((row, i) => row.length !== 2 || !row[1].trim() || (i && row[0]))
  )
    throw new OpError('spec', 'Morphology record outside the declared layout', [
      {at, detail: code || 'code'},
    ]);
  return {
    object: code[0],
    at,
    code,
    lines: repaired(code, cells.map(row => row[1].trim()) as Code['lines'], at),
  };
}

export function readMorphology(
  name: string,
  title: string,
  bytes: Uint8Array,
  elements: boolean,
): (Section | Code)[] {
  const lines = text(bytes)
    .replace(/^\uFEFF/, '')
    .split('\n')
    .map(line => line.replace(/\r$/, ''));
  const full = heading(lines, FULL);
  const starts = lines.flatMap((line, i) => (line === '$' ? [i + 1] : []));
  if (!lines[0].startsWith(title) || full < 0 || !(starts[0] > full))
    throw new OpError('spec', 'Input is not the declared morphology file', [
      {at: name, detail: title},
    ]);
  const codes = starts.map((start, i) => {
    // The last record ends at the first blank line; what follows is the provider's working list.
    const end = i + 1 < starts.length ? starts[i + 1] - 1 : start + 4;
    const at = `${name}:${start + 1}`;
    const block = lines.slice(start, end);
    if (i + 1 === starts.length && lines[end]?.trim())
      throw new OpError('spec', 'Last morphology record does not end', [
        {at, detail: 'blank line'},
      ]);
    const working = block.indexOf(WORKING);
    return record(working < 0 ? block : block.slice(0, working), at);
  });
  const sections = [
    explanation(
      lines,
      ['brief', BRIEF, BRIEF],
      [full, /^Code\tExample in English\tMeaning$/m],
      name,
    ),
  ];
  if (elements)
    sections.push(
      explanation(
        lines,
        ['elements', ELEMENTS, FULL],
        [starts[0] - 1, new RegExp(`^${ELEMENTS}:$`, 'm')],
        name,
      ),
    );
  return [...sections, ...codes];
}

const sectionArticle = ({part, title, body}: Section, id: string): Rec => ({
  id: `note:${id}/${part}`,
  k: ['subj:morphology', `subj:${title.toLowerCase()}`],
  h: title,
  b: body,
  by: 'STEP',
});

/** The fields an input element supplies, to compare with the stored article. */
const supplied = (
  row: Section | Code,
  namespace: string,
  id: string,
): Fields =>
  isSection(row)
    ? [
        ['id', ['note:' + id, row.part].join('/')],
        ['k', ['subj:morphology', 'subj:' + row.title.toLowerCase()]],
        ['h', row.title],
        ['b', row.body],
        ['by', 'STEP'],
      ]
    : [
        ['id', `${namespace}:${row.code}`],
        ['h', row.lines[1]],
        ['b', row.lines[2] || undefined],
        ['by', 'STEP'],
        ['el', row.lines[0]],
        ['ex', row.lines[3] || undefined],
      ];

export function morphologyAdapter(
  id: string,
  title: string,
  namespace: 'morph-heb' | 'morph-grk',
  /** Whether the file explains the elements before its full codes. */
  explained = false,
): Adapter {
  const key = (row: Element) => articleKey(id, row.object);
  return {
    read: inputs =>
      [...inputs].flatMap(([name, bytes]) =>
        readMorphology(name, title, bytes, explained),
      ),
    map(elements) {
      const seen = new Set<string>();
      return [...groupObjects(elements as (Section | Code)[], key)].map(
        ([object, rows]): Mapped => ({
          key: object,
          records: rows.map((row): Mapped['records'][number] => {
            if (isSection(row))
              return {form: 'article', record: sectionArticle(row, id)};
            const {code, at, lines} = row;
            if (seen.has(code))
              throw new OpError('spec', 'Duplicate morphology code', [
                {at, detail: code},
              ]);
            seen.add(code);
            const [el, h, b, ex] = lines;
            return {
              form: 'article',
              record: compact({
                id: `${namespace}:${code}`,
                h,
                b: b || undefined,
                by: 'STEP',
                el,
                ex: ex || undefined,
              }),
            };
          }),
        }),
      );
    },
    check(elements, stored, options) {
      return compareObjects(
        groupObjects(elements as (Section | Code)[], key),
        stored,
        (row, record, items) =>
          compareFields(
            record,
            fieldsWithPreserved(
              record,
              supplied(row, namespace, id),
              options?.preserved,
              'by',
            ),
            row.at,
            items,
          ),
      );
    },
  };
}
