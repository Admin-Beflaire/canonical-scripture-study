/**
 * TIPNR: one article per individual person, group, place or other name, with
 * its relations, its forms and their references. See spec.md in this directory.
 */
import {articleKey} from '@css/contracts/src/data/index.ts';
import type {Adapter, Element, Mapped, Rec} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {
  compareFields,
  compareObjects,
  fieldsWithPreserved,
  groupObjects,
} from '../../src/checks/compare.ts';
import type {Fields} from '../../src/checks/compare.ts';
import {text} from '../../src/common/keys.ts';
import {compact} from '../../src/common/text.ts';
import {STEP_BOOKS} from '../../src/readers/step-tagged.ts';

const SECTION = /^\$==========\s*(PERSON\(s\)|PLACE|PLACE\+PERSON|OTHER)\t*$/;
/** The provider's list of names it moved to another work, with private notes. */
const END = 'EXCLUDED to become Concepts:';
const NAME = /^(\S+@\S+)=([HG]\d{4,5}[A-Za-z]?)$/;
/** The number of the inferred people for whom the provider has no name or number. */
const UNNUMBERED = /^[HG]0000$/;
const REF = /^((?:LXX\.)?([1-4]?[A-Z][A-Za-z]{1,2}))\.(\d+)\.(\d+[a-e]?)$/;
const COORDINATES =
  /^https:\/\/www\.google\.com\/maps\/@(?:(-?[\d.]+, ?-?[\d.]+)|0?),14z$/;

/** Column headings that the provider left at the end of one record. */
const HEADINGS = ['ESV name', 'STEPBible link for Refs', 'Refs'];

/** One line of a name's forms: kind, unique name, tagged form, translation, references. */
interface Form {
  kind: string;
  name: string;
  tagged: string;
  translated: string;
  /** Every reference in full, as supplied. */
  refs: string[];
}

interface Name extends Element {
  person: boolean;
  place: boolean;
  name: string;
  strong: string;
  /** The cells after the name, without the fillers of empty cells. */
  cells: string[];
  forms: Form[];
  /** All names in translation and all Strong's numbers of the closing line. */
  names: string[];
  strongs: string[];
  /** The provider's own description in up to three words. */
  brief: string;
  ambiguity: string;
}

const spec = (message: string, at: string, detail: string) =>
  new OpError('spec', message, [{at, detail}]);

/** The references of a cell; a bare verse number continues the chapter before it. */
function references(cell: string): string[] {
  const refs: string[] = [];
  for (const token of cell.split(/[;,]/).map(ref => ref.trim())) {
    if (!token) continue;
    const before = /^\d+$/.test(token) && REF.exec(refs.at(-1) ?? '');
    refs.push(before ? `${before[1]}.${before[3]}.${token}` : token);
  }
  return refs;
}

function form(line: string, at: string): Form {
  const cells = line.split('\t').map(cell => cell.trim());
  const [kind, name, tagged, translated, refs, ...rest] = cells;
  if (!name || !tagged || rest.some(cell => cell && cell !== '@'))
    throw spec('Name form outside the declared layout', at, kind);
  const found = references(refs);
  if (found.some(ref => ref !== 'etc' && !STEP_BOOKS[REF.exec(ref)?.[2] ?? '']))
    throw spec('Reference outside the declared form', at, refs.slice(0, 80));
  return {kind: kind.replace(/^– /, ''), name, tagged, translated, refs: found};
}

function readName(section: string, lines: string[], at: string): Name {
  const [first, ...cells] = lines[0]
    .split('\t')
    .map(cell => cell.trim().replace(/^>$/, ''));
  const match = NAME.exec(first);
  const forms = lines.filter(line => line.startsWith('– '));
  const total = forms.pop()?.split('\t') ?? [];
  const strongs = (total[3] ?? '').split(',').map(value => value.trim());
  if (
    !match ||
    !cells[6]?.startsWith('#') ||
    total[0] !== '– Total' ||
    !forms.length ||
    strongs.some(value => !/^[HG]\d{4,5}[A-Za-z]?$/.test(value))
  )
    throw spec('Name record outside the declared layout', at, first);
  const tagged = (tag: string) =>
    lines
      .find(line => line.trimStart().startsWith(tag))
      ?.trimStart()
      .slice(tag.length)
      .trim() ?? '';
  const row = {
    object: match[2].slice(0, 2),
    at,
    person: section === 'PERSON(s)',
    place: section.startsWith('PLACE'),
    name: match[1],
    strong: match[2],
    cells,
    forms: forms.map(line => form(line, at)),
    names: total[1].split(' or ').map(value => value.trim()),
    strongs,
    brief: tagged('@Briefest='),
    ambiguity: tagged('@Ambiguity='),
  };
  const lost = unused(row).find(
    cell => !/^[+@]?$/.test(cell) && !HEADINGS.includes(cell),
  );
  if (lost)
    throw spec('Content in a column the section does not use', at, lost);
  return row;
}

/** Cells without a field, except those that only repeat the summary or the coordinates. */
function unused({person, place, cells}: Name): string[] {
  const rest = cells.slice(8);
  if (person) return rest;
  const between = cells.slice(place ? 4 : 1, 5);
  const repeated = place
    ? (/@(-?[\d.]+, ?-?[\d.]+),/.exec(cells[3])?.[1] ?? '')
    : cells[6];
  return [
    ...rest,
    ...between.filter(cell =>
      place
        ? cell.replace(/@0$/, '@') !==
          `https://palopenmaps.org/view/9999/@${repeated}`
        : !repeated.includes(cell),
    ),
  ];
}

function read(name: string, bytes: Uint8Array): Name[] {
  const lines = text(bytes)
    .replace(/^\uFEFF/, '')
    .split('\n')
    .map(line => line.replace(/\r$/, ''));
  const end = lines.findIndex(line => line.trim() === END);
  const starts = lines.flatMap((line, i) =>
    line.startsWith('$=====') && i < end ? [i] : [],
  );
  if (!lines[0].startsWith('TIPNR - ') || !starts.length)
    throw spec('Input is not the declared TIPNR file', name, 'title or end');
  const names: Name[] = [];
  const seen = new Set<string>();
  for (const [i, start] of starts.entries()) {
    const at = `${name}:${start + 1}`;
    const section = SECTION.exec(lines[start]);
    if (!section) throw spec('Unknown section', at, lines[start].trim());
    // The first record of a section can be the provider's description of its columns.
    if (/^(?:UnifiedName|UniqueName)=uStrong\t/.test(lines[start + 1]))
      continue;
    const row = readName(
      section[1],
      lines.slice(start + 1, starts[i + 1] ?? end),
      at,
    );
    for (const one of setApart(row)) {
      const id = identifier(one);
      if (seen.has(id)) throw spec('Duplicate name', at, id);
      seen.add(id);
      names.push(one);
    }
  }
  return names;
}

const identifier = (row: Name) =>
  UNNUMBERED.test(row.strong) || ordinary(row, row.strong)
    ? `note:${row.name}`
    : `strong:${row.strong}`;

/** The references of a form with each book and chapter given once. */
function grouped(refs: readonly string[]): string {
  let result = '';
  let last: RegExpExecArray | null = null;
  for (const ref of refs) {
    const match = REF.exec(ref);
    if (match && match[1] === last?.[1])
      result +=
        match[3] === last[3] ? `,${match[4]}` : `; ${match[3]}.${match[4]}`;
    else result += `${result && '; '}${ref}`;
    last = match;
  }
  return result;
}

/** The complete references of a grouped list. */
function ungrouped(value: string): string[] {
  const refs: string[] = [];
  let book = '';
  for (const group of value ? value.split('; ') : []) {
    const [head, ...verses] = group.split(',');
    const full = /^\d/.test(head) && /^\d+\.\d+[a-e]?$/.test(head);
    refs.push(full ? `${book}.${head}` : head);
    const chapter = refs[refs.length - 1].replace(/\.[^.]*$/, '');
    book = chapter.replace(/\.[^.]*$/, '');
    refs.push(...verses.map(verse => `${chapter}.${verse}`));
  }
  return refs;
}

/** The verses of an individual who is only implied: no word there carries a number. */
const mentions = (row: Name): Rec[] =>
  row.forms
    .filter(({tagged}) => tagged.endsWith('=.'))
    .flatMap(({refs}) => refs)
    .map(ref => {
      const [, , book, chapter, verse] = REF.exec(ref)!;
      return {
        s: ref,
        n: `${STEP_BOOKS[book]}.${chapter}.${verse.replace(/\D$/, '')}`,
      };
    });

/** The period that the provider's description of a person ends with. */
const PERIOD =
  /,? ?\b(?:living (?:at the time|before|during|after)|(?:at|of) the time)\b.*$/;
const SUPERNATURAL = 'Supernatural';

/**
 * What the provider has wrong or decides without the text, by the number of the
 * record: `fields` left out, and the numbers of names that are not of this one.
 */
const WRONG: Readonly<
  Record<string, {fields?: readonly string[]; names?: readonly string[]}>
> = {
  /* Satan: the word for worthless people is no name of his. */
  H7854: {names: ['H1100G']},
  /* Mary: the tribe of Levi here, of Judah in the summary; `brief` has a slip and repeats `desc`. */
  G3137G: {fields: ['area', 'brief']},
  /* John the Baptist: the tribe of Judah here, but his father is a priest (Luke 1:5). */
  G2491G: {fields: ['area']},
  /* Lappidoth: a woman here, but the husband of Deborah (Judges 4:4). */
  H3941: {fields: ['type']},
  /* Jesus: `brief` has Joseph's son without the reserve of Luke 3:23. */
  G2424G: {fields: ['brief']},
  /* The shining one of Isaiah 14 is the king of Babylon in his song. */
  H1966: {fields: ['type']},
  /* Azazel: a being, a place or the goat itself is disputed. */
  H5799: {fields: ['type']},
  /* Michael of Daniel, Jude and Revelation is no man. */
  H4317Q: {fields: ['type']},
  /* Gog of Ezekiel is a ruler, no place. */
  H1463H: {fields: ['type', 'openbible', 'founder', 'map']},
};

/**
 * A name that the provider puts in the article of an individual, though whether
 * it is his there is a matter of interpretation: it gets an article of its own.
 */
const APART: Readonly<Record<string, {number: string; name: string}>> = {
  G2424G: {number: 'H6005', name: 'Immanuel@Isa.7.14-Mat'},
};

/** The record, and where `APART` names it, the name set apart from it. */
function setApart(row: Name): Name[] {
  const apart = APART[row.strong];
  if (!apart) return [row];
  const {number, name} = apart;
  const isApart = ({tagged}: Form) => tagged.startsWith(number);
  if (!row.forms.some(isApart))
    throw spec('Name to set apart is not in its record', row.at, number);
  return [
    {
      ...row,
      forms: row.forms.filter(form => !isApart(form)),
      strongs: row.strongs.filter(value => value !== number),
    },
    {
      ...row,
      object: number.slice(0, 2),
      name,
      strong: number,
      cells: ['', '', '', '', '', '', '#', ''],
      forms: row.forms.filter(isApart).map(form => ({...form, name})),
      names: [name.split('@')[0]],
      strongs: [number],
      brief: '',
      ambiguity: '',
    },
  ];
}

/** Whether a form carries a number that is not of this individual. */
const foreign = (row: Name, tagged: string) =>
  WRONG[row.strong]?.names?.some(name => tagged.startsWith(name)) ?? false;

/** The role in a description: not the period, nor what `type` already says. */
function role(row: Name): string {
  if (row.cells[7] === SUPERNATURAL) return '';
  const value = row.cells[0].replace(PERIOD, '').replace(/ of$/, '').trim();
  const guessed = row.cells[7] === 'Group' && value.includes('(?)');
  return guessed || /^(?:Man|Woman)$/.test(value) ? '' : value;
}

const alternative = (name: string, unified: string) =>
  name === unified ? undefined : name.replace(`|${unified}`, '');

const coordinates = (row: Name) => {
  const match = COORDINATES.exec(row.cells[3]);
  if (!match) throw spec('Map link outside the form', row.at, row.cells[3]);
  return match[1];
};

/** The cells whose meaning depends on the section, in field order. */
function sectionFields(row: Name): Rec {
  const [one, two, three, four, five, area] = row.cells;
  const own = row.person
    ? {
        desc: role(row),
        parents: two,
        siblings: three,
        partners: four,
        offspring: five,
      }
    : row.place
      ? {openbible: one, founder: two, people: three, map: coordinates(row)}
      : {desc: role(row)};
  return {...own, area};
}

/**
 * Numbers of an ordinary word that a compound name only contains: they are not
 * keys. Where it is the record's own number, the article is named instead.
 */
const ORDINARY: Readonly<Record<string, string>> = {
  Tob: 'H0376G',
  Three_Taverns: 'G5140',
  Straight: 'G2117',
  Urim: 'G1212',
};

const ordinary = (row: Name, value: string) =>
  ORDINARY[row.name.split('@')[0]] === value;

/**
 * Plain numbers under which the texts tag words of a name that TIPNR numbers
 * with a letter. Listed, because most lettered numbers share their plain number
 * with a common word, which would then answer with a name.
 */
const PLAIN = new Set([
  'G0963',
  'G1228',
  'G1665',
  'G2131',
  'G2242',
  'G5095',
  'G5547',
  'H0024',
  'H2227',
  'H3079',
  'H3876',
  'H5571',
  'H6870',
]);

/** The `strong:` keys beside the identifier. */
function numberKeys(row: Name): string[] {
  const numbers = row.strongs.filter(
    value => !UNNUMBERED.test(value) && !foreign(row, value),
  );
  const plain = [row.strong, ...numbers]
    .map(value => value.replace(/(?<=\d)[A-Za-z]$/, ''))
    .filter(value => PLAIN.has(value));
  const further = numbers.filter(value => value !== row.strong);
  return [...new Set([...further, ...plain])]
    .filter(value => value !== row.strong && !ordinary(row, value))
    .map(value => `strong:${value}`);
}

function article(row: Name): Rec {
  const fields = sectionFields(row);
  if (fields.parents === '+') delete fields.parents;
  if (fields.founder === '+') delete fields.founder;
  const names = [row.name.split('@')[0].replaceAll('_', ' '), ...row.names];
  const record = compact({
    id: identifier(row),
    k: [
      ...new Set([
        ...numberKeys(row),
        ...names.map(name => `subj:${name.toLowerCase()}`),
      ]),
    ],
    p: mentions(row),
    h: row.name,
    by: 'STEP',
    type: row.cells[7],
    ...fields,
    forms: row.forms
      .filter(({tagged}) => !foreign(row, tagged))
      .map(({kind, name, tagged, translated, refs}) =>
        compact({
          kind,
          name: alternative(name, row.name),
          s: tagged,
          t: translated,
          refs: grouped(refs),
        }),
      ),
    brief: row.cells[7] === SUPERNATURAL ? '' : row.brief,
    amb: row.ambiguity,
  });
  for (const field of WRONG[row.strong]?.fields ?? []) delete record[field];
  return record;
}

/** Forms with their references written out, to compare with the supplied lines. */
const written = (forms: unknown) =>
  (Array.isArray(forms) ? (forms as Rec[]) : []).map(form => [
    form.kind,
    form.name ?? null,
    form.s,
    form.t ?? '',
    ...ungrouped(String(form.refs ?? '')),
  ]);

function supplied(row: Name, record: Rec): Fields {
  const being = row.cells[7] === 'Supernatural';
  const [one, two, three, four, five, area] = row.cells.map(cell =>
    cell === '+' ? '' : cell,
  );
  const [said] = one.split(
    /,? *(?:living (?=at the time|before|during|after)|(?:at|of) the time )/,
  );
  const plain = said.replace(/ of$/, '');
  const guess = row.cells[7] === 'Group' && /\(\?\)/.test(plain);
  const what = being || guess || ['Man', 'Woman'].includes(plain) ? '' : plain;
  const wrong = WRONG[row.strong] ?? {};
  const keys = numberKeys(row);
  for (const name of [
    row.name.slice(0, row.name.indexOf('@')).split('_').join(' '),
    ...row.names,
  ])
    keys.push('subj:' + name.toLowerCase());
  const own = row.forms.filter(
    ({tagged}) =>
      !wrong.names?.includes(tagged.split('«')[0].slice(0, 5)) &&
      !wrong.names?.includes(tagged.split('«')[0]),
  );
  const forms = own.map(line => [
    line.kind,
    line.name === row.name ? null : line.name.split(`|${row.name}`).join(''),
    line.tagged,
    line.translated,
    ...line.refs,
  ]);
  const same = JSON.stringify(written(record.forms)) === JSON.stringify(forms);
  const relations: Fields = row.person
    ? [
        ['desc', what],
        ['parents', two],
        ['siblings', three],
        ['partners', four],
        ['offspring', five],
      ]
    : row.place
      ? [
          ['openbible', one],
          ['founder', two],
          ['people', three],
          ['map', four.split('@')[1].slice(0, -4).replace(/^0$/, '')],
        ]
      : [['desc', what]];
  const all: Fields = [
    ['id', identifier(row)],
    ['k', keys.filter((key, i) => keys.indexOf(key) === i)],
    ['p', mentions(row)],
    ['h', row.name],
    ['by', 'STEP'],
    ['type', row.cells[7]],
    ...relations,
    ['area', area],
    ['forms', same ? record.forms : forms],
    ['brief', being ? '' : row.brief],
    ['amb', row.ambiguity],
  ];
  return all.map(([name, value]) =>
    wrong.fields?.includes(name) ? [name, undefined] : [name, value],
  );
}

const key = (row: Element) => articleKey('tipnr', row.object);

export const adapter: Adapter = {
  read: inputs => [...inputs].flatMap(([name, bytes]) => read(name, bytes)),
  map: elements =>
    [...groupObjects(elements as Name[], key)].map(
      ([object, rows]): Mapped => ({
        key: object,
        records: rows.map(row => ({form: 'article', record: article(row)})),
      }),
    ),
  check: (elements, stored, options) =>
    compareObjects(
      groupObjects(elements as Name[], key),
      stored,
      (row, record, items) =>
        compareFields(
          record,
          fieldsWithPreserved(
            record,
            supplied(row, record),
            options?.preserved,
            'by',
          ),
          row.at,
          items,
        ),
    ),
};
