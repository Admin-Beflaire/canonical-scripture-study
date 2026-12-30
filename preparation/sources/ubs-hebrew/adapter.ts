/** UBS Dictionary of Biblical Hebrew: one article per entry, its meanings with their verses. See spec.md. */
import {articleKey, READER_BOOKS} from '@css/contracts/src/data/index.ts';
import type {Adapter, Element, Mapped, Rec} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {
  compareFields,
  compareObjects,
  fieldsWithPreserved,
  groupObjects,
} from '../../src/checks/compare.ts';
import {collapse} from '../../src/common/articles.ts';
import {text} from '../../src/common/keys.ts';
import {compact} from '../../src/common/text.ts';

/** Entries in one object, in file order: well under 1 MiB. */
const PER_PART = 400;
/** Book, chapter, verse and word, then marks of the provider's notes. */
const CODE = /^(\d{3})(\d{3})(\d{3})\d{5}(?:!?\{N:-?\d+\})*$/;
const STRONG = /^[HA](\d{4})[a-f]?$/;
const HANDBOOK = /^(Fauna|Flora|Realia):([\d.]+)$/i;
/** Marks of writing direction, which nobody sees. */
const DIRECTION = /[\u200e\u200f]/g;

interface Domain {
  Domain: string;
  DomainSource?: string | null;
}
interface Meaning {
  LEXID: string;
  LEXDomains?: Domain[] | null;
  LEXForms?: string[] | null;
  LEXCollocations?: string[] | null;
  LEXSynonyms?: string[] | null;
  LEXAntonyms?: string[] | null;
  LEXSenses: {
    LanguageCode: string;
    DefinitionShort: string;
    Glosses: string[];
  }[];
  LEXReferences?: string[] | null;
  LEXLinks?: string[] | null;
}
interface Supplied {
  MainId: string;
  Lemma: string;
  AlternateLemmas?: string[] | null;
  StrongCodes?: string[] | null;
  BaseForms: {
    PartsOfSpeech?: string[] | null;
    RelatedLemmas?: {Word: string}[] | null;
    RelatedNames?: {Word: string}[] | null;
    LEXMeanings: Meaning[];
  }[];
}
interface Entry extends Element {
  entry: Supplied;
}

const spec = (message: string, at: string, detail: string) =>
  new OpError('spec', message, [{at, detail}]);

/** The verse of a reference code as book, chapter and verse. */
function verse(code: string, at: string): [string, number, number] {
  const m = CODE.exec(code);
  const book = READER_BOOKS[Number(m?.[1]) - 1];
  if (!m || !book || Number(m[1]) > 39 || !Number(m[3]))
    throw spec('Reference outside the declared form', at, code);
  return [book, Number(m[2]), Number(m[3])];
}

/** The verses of a meaning, a string for each run of one book: `Gen.1.1,3;2.4`. */
export function verseRuns(codes: readonly string[], at = 'verses'): string[] {
  const runs: string[] = [];
  let [last, chapter, number] = ['', 0, 0];
  for (const code of codes) {
    const [book, c, v] = verse(code, at);
    if (book === last && c === chapter && v === number) continue;
    if (book !== last) runs.push(`${book}.${c}.${v}`);
    else runs[runs.length - 1] += c === chapter ? `,${v}` : `;${c}.${v}`;
    [last, chapter, number] = [book, c, v];
  }
  return runs;
}

/** A definition as reading text: links and italics keep their words, codes become verses, note marks go. */
function definition(value: string, at: string): string {
  const read = value
    .replace(/\{L:([^<{}]*)<[^<>]*>\}/g, '$1')
    .replace(/\{A:([^{}]*)\}/g, '$1')
    .replace(/\{N:[^{}]*\}/g, '')
    .replace(/\|i([^|]*)\|i\*/g, '$1')
    .replace(/\{S:(\d{9})(\d{5})\d*\}/g, (_, place: string, word: string) =>
      verse(place + word, at).join('.'),
    );
  if (/[{}<>|]/.test(read.replace(/ > /g, ' ')))
    throw spec('Definition outside the declared layout', at, read.slice(0, 80));
  return collapse(read.replace(DIRECTION, ''));
}

function read(inputs: Iterable<readonly [string, Uint8Array]>): Entry[] {
  const seen = new Set<string>();
  return [...inputs].flatMap(([name, bytes]) => {
    let entries: Supplied[];
    try {
      entries = JSON.parse(text(bytes).replace(/^\uFEFF/, '')) as Supplied[];
    } catch {
      throw spec('Input is not the declared JSON file', name, 'JSON');
    }
    return entries.map((entry, i) => {
      const at = `${name}:${entry.MainId}`;
      const meanings = entry.BaseForms?.flatMap(form => form.LEXMeanings);
      if (
        !/^\d{15}$/.test(entry.MainId ?? '') ||
        seen.has(entry.MainId) ||
        !entry.Lemma?.trim() ||
        !meanings ||
        meanings.some(
          ({LEXSenses: s}) => s?.length !== 1 || s[0].LanguageCode !== 'en',
        )
      )
        throw spec('Entry outside the declared layout', at, 'id, lemma, sense');
      seen.add(entry.MainId);
      const part = String(Math.floor(i / PER_PART) + 1).padStart(2, '0');
      return {object: part, at, entry};
    });
  });
}

const tidy = (values: readonly string[] | null | undefined) => [
  ...new Set(
    (values ?? [])
      .map(value => collapse(value.replace(DIRECTION, '')))
      .filter(Boolean),
  ),
];

function meaning(supplied: Meaning, at: string): Rec {
  const [{Glosses, DefinitionShort}] = supplied.LEXSenses;
  return compact({
    g: tidy(Glosses),
    d: definition(DefinitionShort ?? '', at),
    dom: (supplied.LEXDomains ?? []).map(({Domain, DomainSource}) =>
      DomainSource ? `${Domain} < ${DomainSource}` : Domain,
    ),
    f: tidy(supplied.LEXForms),
    w: tidy(supplied.LEXCollocations),
    syn: tidy(supplied.LEXSynonyms),
    ant: tidy(supplied.LEXAntonyms),
    see: (supplied.LEXLinks ?? []).flatMap(link => {
      const m = HANDBOOK.exec(link);
      return m ? [`note:ubs-realia/${m[1].toLowerCase()}.${m[2]}`] : [];
    }),
    r: verseRuns(supplied.LEXReferences ?? [], at),
  });
}

function article({entry, at}: Entry): Rec {
  const strongs = (entry.StrongCodes ?? []).flatMap(code => {
    const m = STRONG.exec(code);
    return m ? [`strong:H${m[1]}`] : [];
  });
  const lemmas = tidy([entry.Lemma, ...(entry.AlternateLemmas ?? [])]);
  return compact({
    id: `note:ubs-hebrew/${entry.MainId.slice(0, 6)}`,
    k: [...new Set([...strongs, ...lemmas.map(lemma => `lemma:${lemma}`)])],
    h: collapse(entry.Lemma),
    by: 'UBS',
    forms: entry.BaseForms.map(form =>
      compact({
        pos: tidy(form.PartsOfSpeech),
        rel: tidy(form.RelatedLemmas?.map(({Word}) => Word)),
        names: tidy(form.RelatedNames?.map(({Word}) => Word)),
        sn: form.LEXMeanings.map(sense => meaning(sense, at)),
      }),
    ),
  });
}

/** The verses that stored runs stand for, read back one by one. */
function verses(runs: readonly string[]): string[] {
  return runs.flatMap(run => {
    const [book, ...rest] = run.split('.');
    let chapter = '';
    return rest
      .join('.')
      .split(/[;,]/)
      .map(place => {
        const [a, b] = place.split('.');
        if (b) chapter = a;
        return `${book} ${chapter}:${b ?? a}`;
      });
  });
}

/** The verses the provider's codes name, taken from the digits. */
function suppliedVerses(codes: readonly string[]): string[] {
  const all = codes.map(
    code =>
      `${READER_BOOKS[+code.slice(0, 3) - 1]} ${+code.slice(3, 6)}:${+code.slice(6, 9)}`,
  );
  return all.filter((v, i) => v !== all[i - 1]);
}

/** The words of a supplied definition, read mark by mark: a second reading beside `definition`. */
function suppliedWords(value: string): string[] {
  let read = '';
  for (let rest = value; rest;) {
    const open = rest.indexOf('{');
    read += open < 0 ? rest : rest.slice(0, open);
    if (open < 0) break;
    const close = rest.indexOf('}', open);
    const [kind, held] = [rest[open + 1], rest.slice(open + 3, close)];
    if (kind === 'L') read += held.split('<')[0];
    else if (kind === 'A') read += held;
    else if (kind === 'S')
      read += suppliedVerses([held])[0].replace(/[ :]/g, '.');
    rest = rest.slice(close + 1);
  }
  return wordsOf(read.split('|i*').join('').split('|i').join(''));
}
const wordsOf = (value: string) =>
  value.split(/[\s\u200e\u200f]+/).filter(Boolean);

const key = (row: Element) => articleKey('ubs-hebrew', row.object);

export const adapter: Adapter = {
  read: inputs => read(inputs),
  map: elements =>
    [...groupObjects(elements as Entry[], key)].map(
      ([object, rows]): Mapped => ({
        key: object,
        records: rows.map(row => ({form: 'article', record: article(row)})),
      }),
    ),
  check: (elements, stored, options) =>
    compareObjects(
      groupObjects(elements as Entry[], key),
      stored,
      (row, record, items) => {
        const expected = article(row);
        const senses = ((record.forms ?? []) as Rec[]).flatMap(
          form => (form.sn ?? []) as Rec[],
        );
        const supplied = row.entry.BaseForms.flatMap(form => form.LEXMeanings);
        for (const [i, sense] of supplied.entries()) {
          const own = verses((senses[i]?.r ?? []) as string[]);
          const given = suppliedVerses(sense.LEXReferences ?? []);
          if (own.join() !== given.join())
            items.push({
              at: row.at,
              detail: `forms: verses of meaning ${i + 1} differ from the source`,
            });
          const [{DefinitionShort: text, Glosses}] = sense.LEXSenses;
          const same =
            wordsOf(String(senses[i]?.d ?? '')).join(' ') ===
              suppliedWords(text ?? '').join(' ') &&
            Glosses.every(
              gloss =>
                ((senses[i]?.g ?? []) as string[]).some(
                  own => own === wordsOf(gloss).join(' '),
                ) || !gloss.trim(),
            );
          if (!same)
            items.push({
              at: row.at,
              detail: `forms: wording of meaning ${i + 1} differs from the source`,
            });
        }
        compareFields(
          record,
          fieldsWithPreserved(
            record,
            ['id', 'k', 'h', 'by', 'forms'].map(
              field => [field, expected[field]] as const,
            ),
            options?.preserved,
            'by',
          ),
          row.at,
          items,
        );
      },
    ),
};
