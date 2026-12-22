/** Character-study adapter: see spec.md. */
import {articleKey, isBook} from '@css/contracts/src/data/index.ts';
import type {Adapter, Element, Mapped} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {
  compareFields,
  compareObjects,
  fieldsWithPreserved,
  groupObjects,
} from '../../src/checks/compare.ts';
import {text} from '../../src/common/keys.ts';
import {NRSVA} from '../../src/common/nrsva.ts';
import {compact} from '../../src/common/text.ts';

const ID = 'character-study';
const ADDITIONS = 'character-additions.json';
const STUDY = 'gods-character.en.md';
const BY = 'MG';

interface Passage {
  s: string;
  n: string | [string, string];
}

interface Article extends Element {
  id: string;
  heading: string;
  body: string;
  refs: Passage[];
}

const BOOK_NAMES: Record<string, string> = {
  Genesis: 'Gen',
  Exodus: 'Exod',
  Numbers: 'Num',
  Deuteronomy: 'Deut',
  Nehemiah: 'Neh',
  Psalm: 'Ps',
  Psalms: 'Ps',
  Proverbs: 'Prov',
  Isaiah: 'Isa',
  Lamentations: 'Lam',
  Ezekiel: 'Ezek',
  Hosea: 'Hos',
  Zechariah: 'Zech',
  Matthew: 'Matt',
  Romans: 'Rom',
  Corinthians: 'Cor',
  Galatians: 'Gal',
  Ephesians: 'Eph',
  Philippians: 'Phil',
  Hebrews: 'Heb',
  James: 'Jas',
  Peter: 'Pet',
  Revelation: 'Rev',
};

const fail = (message: string): never => {
  throw new OpError('spec', message);
};

function book(name: string): string {
  const match = /^(\d) (.+)$/.exec(name);
  const prefix = match?.[1] ?? '';
  const token = match?.[2] ?? name;
  const id = prefix + (BOOK_NAMES[token] ?? token);
  if (!isBook(id))
    return fail(`Unrecognized Scripture reference book: ${name}`);
  return id;
}

/** Exact named citations, including comma lists and inherited chapter references.
 * A letter suffix identifies an excerpt of a verse, retrieved at the whole verse.
 * A passage cited for several attributes is listed once.
 */
const CITATION =
  /\b((?:[1-3] )?[A-Z][a-z]+) (\d+:\d+[a-z]?(?:[–-]\d+[a-z]?)?(?:(?:, |; \d+:)\d+[a-z]?(?:[–-]\d+[a-z]?)?)*)/g;

function refs(body: string): Passage[] {
  const result = new Map<string, Passage>();
  for (const [source, name, ranges] of body.matchAll(CITATION)) {
    const id = book(name);
    for (const clause of ranges.split('; ')) {
      const [chapter, verses] = clause.split(':');
      const labels = NRSVA[id]?.find(([c]) => c === chapter)?.[1];
      for (const part of verses.split(', ')) {
        const [from, to = from] = part.replace(/[a-z]/g, '').split(/[–-]/);
        const first = labels?.indexOf(from) ?? -1;
        const last = labels?.indexOf(to) ?? -1;
        if (first < 0 || last < first)
          return fail(`Reference outside the verse list: ${source}`);
        const start = `${id}.${chapter}.${from}`;
        const end = `${id}.${chapter}.${to}`;
        const key = `${start}-${end}`;
        if (!result.has(key))
          result.set(key, {s: source, n: start === end ? start : [start, end]});
      }
    }
  }
  return [...result.values()];
}

interface Additions {
  additions_format: string;
  name: string;
  governing_principle: string;
  attributes: {
    attribute: string;
    interpretive_significance: string;
    references: string[];
  }[];
}

/** The site-relative pointer to another page, which leads nowhere in Study. */
const SITE_POINTER =
  / For a broader introduction, see \[[^\]]+\]\(\/who-god-is\/\)\.$/m;

/** The published sections without front matter, site pointer and the separately
 * copyrighted Scripture quotations, whose reference labels stay.
 */
function published(markdown: string): string[] {
  const body = markdown
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .replace(SITE_POINTER, '')
    .replace(/^> (\*\*.+\*\*)\n> “.+”$/gm, '$1');
  if (/^>/m.test(body)) return fail('Unexpected Scripture quotation layout');
  if (body.includes('](/')) return fail('Unexpected site-relative link');
  return body
    .trim()
    .split(/^(?=## )/m)
    .map(section => section.trim());
}

/** One published attribute followed by its approved additions, marked as such. */
function enriched(
  section: string,
  addition: Additions['attributes'][number],
  number: number,
): string {
  if (!section.startsWith(`## ${number}. ${addition.attribute}\n`))
    return fail(`Additions do not match published attribute ${number}`);
  if (!addition.interpretive_significance)
    return fail(`Attribute ${number} has no interpretive significance`);
  const further = addition.references.join('; ');
  return [
    section,
    `**Interpretive significance (added):** ${addition.interpretive_significance}`,
    ...(further ? [`**Further references (added):** ${further}`] : []),
  ].join('\n\n');
}

function reference(markdown: string, additions: Additions): Article {
  const {name, governing_principle: principle, attributes} = additions;
  if (additions.additions_format !== 'character-additions/1' || !principle)
    return fail('Invalid approved additions');
  const sections = published(markdown);
  // The introduction, the attributes and the summary.
  if (sections.length !== attributes.length + 2)
    return fail('Additions do not cover the published attributes');
  const body = [
    `## Governing principle (added)\n\n${principle}`,
    sections[0],
    ...attributes.map((row, i) => enriched(sections[i + 1], row, i + 1)),
    sections[sections.length - 1],
  ].join('\n\n');
  return {
    object: 'reference',
    at: STUDY,
    id: 'character:reference',
    heading: name,
    body,
    refs: refs(body),
  };
}

const fields = (row: Article) =>
  [
    ['id', row.id],
    ['h', row.heading],
    ['b', row.body],
    ['refs', row.refs],
    ['by', BY],
  ] as const;
const keyOf = (row: Article) => articleKey(ID, row.object);

export const adapter: Adapter = {
  read(inputs) {
    const study = inputs.get(STUDY);
    const additions = inputs.get(ADDITIONS);
    if (!study || !additions)
      return fail('Character study requires both approved inputs');
    return [reference(text(study), JSON.parse(text(additions)) as Additions)];
  },
  map(elements): Mapped[] {
    return [...groupObjects(elements as Article[], keyOf)].map(
      ([key, rows]) => ({
        key,
        records: rows.map(row => ({
          form: 'article',
          record: compact(Object.fromEntries(fields(row))),
        })),
      }),
    );
  },
  check(elements, stored, options) {
    return compareObjects(
      groupObjects(elements as Article[], keyOf),
      stored,
      (row, record, items) =>
        compareFields(
          record,
          fieldsWithPreserved(record, fields(row), options?.preserved, 'by'),
          row.at,
          items,
        ),
    );
  },
};
