/** Character-study adapter: see spec.md. */
import {articleKey, isBook} from '@css/contracts/src/data/index.ts';
import type {Adapter, Element, Mapped, Rec} from '../../src/context.ts';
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
const REFERENCE = 'character-reference.json';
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
  if (!isBook(id)) return fail(`Unrecognized Scripture reference book: ${name}`);
  return id;
}

/** Exact named citations, including comma lists and inherited chapter references.
 * A letter suffix identifies an excerpt of a verse, retrieved at the whole verse.
 */
const CITATION =
  /\b((?:[1-3] )?[A-Z][a-z]+) (\d+:\d+[a-z]?(?:[–-]\d+[a-z]?)?(?:(?:, |; \d+:)\d+[a-z]?(?:[–-]\d+[a-z]?)?)*)/g;

function refs(body: string): Passage[] {
  const result: Passage[] = [];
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
        result.push({s: source, n: start === end ? start : [start, end]});
      }
    }
  }
  return result;
}

const strings = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every(v => typeof v === 'string' && v.trim());

function reference(bytes: Uint8Array): Article {
  const input = JSON.parse(text(bytes)) as Rec;
  const statement = input.statement as Rec | undefined;
  const significance = input.interpretive_significance;
  if (
    input.reference_format !== 'character-reference/1' ||
    input.name !== "God's Character" ||
    typeof input.version !== 'string' ||
    !statement ||
    statement.statement_format !== 'character-statement/1' ||
    statement.status !== 'approved' ||
    typeof statement.owner_approval_ref !== 'string' ||
    !strings(statement.wording) ||
    !strings(statement.scripture_basis) ||
    !strings(significance) ||
    significance.length !== 17 ||
    typeof input.governing_principle !== 'string' ||
    !input.governing_principle.trim()
  )
    return fail('Invalid approved character reference');
  const sections: string[][] = [[]];
  for (const paragraph of statement.wording) {
    if (paragraph.startsWith('## ')) sections.push([]);
    sections.at(-1)!.push(paragraph);
  }
  if (sections.length !== 17 || sections.some(s => s.length === 0))
    return fail('Reference must contain exactly 17 attributes');
  const basis = statement.scripture_basis.flatMap(citation => {
    const found = refs(citation);
    if (!found.length) return fail(`Unreadable reference: ${citation}`);
    return found;
  });
  const body = [
    input.governing_principle,
    ...sections.map((section, i) =>
      [
        ...section,
        '**Interpretive significance**',
        significance[i],
        `Published study: [[character:study/${i + 1}]]`,
      ].join('\n\n'),
    ),
  ].join('\n\n');
  return {
    object: 'reference',
    at: REFERENCE,
    id: 'character:reference',
    heading: input.name,
    body,
    refs: basis,
  };
}

/** Keep the original article sections, but not the separately copyrighted
 * Scripture quotation wording. The only admitted block-quote form is one
 * citation line and one quoted-text line; retain the citation in the body.
 */
function study(bytes: Uint8Array): Article[] {
  const source = text(bytes);
  const lines = source.split(/\r?\n/);
  const frontEnd = lines.indexOf('---', 1);
  if (
    lines[0] !== '---' ||
    frontEnd < 0 ||
    !lines.slice(1, frontEnd).includes('draft: false') ||
    !lines.slice(1, frontEnd).includes('slug: "gods-character"')
  )
    return fail('Unexpected published study front matter');
  const sections: Article[] = [];
  let section: Article | undefined;
  let content: string[] = [];
  let quotes = 0;
  function finish() {
    if (!section) return;
    if (quotes !== (/^character:study\/\d+$/.test(section.id) ? 1 : 0))
      return fail('Unexpected quotation count in study section');
    section.body = content.join('\n').trim();
    if (!section.body) return fail('Empty study section');
    section.refs = refs(section.body);
    sections.push(section);
    content = [];
    quotes = 0;
  }
  for (let i = frontEnd + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('## ')) {
      finish();
      const heading = line.slice(3);
      const number = /^(\d+)\. /.exec(heading)?.[1];
      const key = number ?? (sections.length === 0 ? 'introduction' : 'summary');
      if (
        (sections.length === 0 && heading !== 'What Is God Really Like?') ||
        (sections.length > 0 &&
          sections.length <= 17 &&
          number !== String(sections.length)) ||
        (sections.length === 18 && heading !== 'Summary') ||
        sections.length > 18
      )
        return fail('Unexpected study heading or attribute order');
      section = {
        object: 'study',
        at: `${STUDY}:${i + 1}`,
        id: `character:study/${key}`,
        heading,
        body: '',
        refs: [],
      };
    } else if (line.startsWith('>')) {
      const citation = /^> \*\*(.+)\*\*$/.exec(line)?.[1];
      const quoted = lines[++i];
      if (
        !section ||
        !citation ||
        !refs(citation).length ||
        !quoted?.startsWith('> “') ||
        !quoted.endsWith('”')
      )
        return fail('Unexpected Scripture quotation layout');
      content.push(`**${citation}**`);
      quotes++;
    } else if (section) content.push(line);
    else if (line.trim()) return fail('Text outside the study sections');
  }
  finish();
  if (sections.length !== 19)
    return fail('Study needs introduction, 17 attributes and summary');
  return [
    {
      object: 'study',
      at: STUDY,
      id: 'character:study',
      heading: "What Does the Bible Say About God's Character?",
      body: sections.map(s => `- ${s.heading}: [[${s.id}]]`).join('\n'),
      refs: [],
    },
    ...sections,
  ];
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
    const concise = inputs.get(REFERENCE);
    const published = inputs.get(STUDY);
    if (inputs.size !== 2 || !concise || !published)
      return fail('Character study requires both approved inputs');
    return [reference(concise), ...study(published)];
  },
  map(elements): Mapped[] {
    return [...groupObjects(elements as Article[], keyOf)].map(([key, rows]) => ({
      key,
      records: rows.map(row => ({
        form: 'article',
        record: compact(Object.fromEntries(fields(row))),
      })),
    }));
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
