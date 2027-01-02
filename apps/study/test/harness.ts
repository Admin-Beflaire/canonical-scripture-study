/**
 * The connected Study test collection: the pilot sources prepared, checked and
 * indexed by preparation from its real input excerpts, with a literary
 * division, read through local SQLite as D1 and an in-memory bucket as R2.
 */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import type {DatabaseSync, SQLInputValue} from 'node:sqlite';
import {
  ADMISSION,
  FIXTURE_MODULES,
  firstInput,
  fixture,
  instance,
  notesInputs,
  notesScheme,
} from '../../../preparation/test/harness.ts';
import {MODULES} from '../../../preparation/src/modules.ts';
import type {SourceModule} from '../../../preparation/src/context.ts';
import {
  PUBLISH,
  buildAidRows,
  buildPassageRows,
  buildSearchRows,
  serializeObject,
  textKey,
  type MapLine,
} from '@css/contracts/src/data/index.ts';
import {BOUNDS, type Bounds} from '../src/config.ts';
import {NRSVA} from '../src/refs.ts';
import type {Deps} from '../src/context.ts';
import {tool, type Name} from '../src/tools.ts';
import {
  LAYOUTS,
  LESSONS,
  ALL_STEPS,
  OWN_STEPS,
  ROUNDS,
  SOURCE_RULES,
  markOf,
  stepBefore,
  type Guidance,
  type Step,
  type Studied,
} from '../src/guidance.ts';

/** The guidance files as the Worker bundles them. */
const read = (file: string) =>
  readFileSync(new URL(`../guidance/${file}`, import.meta.url), 'utf8');

const texts = <const T extends readonly string[]>(
  names: T,
  file: (name: string) => string,
) =>
  Object.fromEntries(names.map(name => [name, read(file(name))])) as Record<
    T[number],
    string
  >;

export const GUIDANCE: Guidance = {
  core: read('core.md'),
  tools: read('tools.md'),
  godsCharacter: read('gods-character.md'),
  points: read('points.md'),
  search: read('search.md'),
  thing: read('thing.md'),
  plan: read('plan.md'),
  check: read('check.md'),
  conclusion: read('conclusion.md'),
  studyFile: read('study-file.md'),
  views: read('views.md'),
  variants: read('variants.md'),
  websites: read('websites.md'),
  presentation: read('presentation.md'),
  steps: texts(ALL_STEPS, step => `steps/${step}.md`),
  own: texts(OWN_STEPS, name => `steps/${name}.md`),
  wisdom: texts(ROUNDS, round => `wisdom/${round}.md`),
  layouts: texts(LAYOUTS, kind => `layouts/${kind}.md`),
  lessons: texts(LESSONS, step => `layouts/explanation/${step}.md`),
  lessonCheck: read('layouts/explanation/check.md'),
  translationCheck: read('layouts/translation/check.md'),
  sources: texts(SOURCE_RULES, id => `sources/${id}.md`),
  dictionaries: read('types/dictionaries.md'),
};

/** What a step takes from the step before it: placeholder answers to its questions, and its mark. */
export async function beforeFor(study: Studied, step: Step) {
  const before = stepBefore(GUIDANCE, study.kind, step);
  return before
    ? {
        answers: before.asked.map(() => 'found'),
        mark: await markOf({...study, kind: before.kind}, before.step),
      }
    : {};
}

/** A parsed tool result; its shape is what the assertions check. */
export type Json = ReturnType<typeof JSON.parse>;

/** Faults injected into the next D1 batches, R2 requests or R2 bodies (which fail after their first bytes). */
export interface Faults {
  d1: Error[];
  r2: Error[];
  body: Error[];
}

export function d1(db: DatabaseSync, faults: Faults): D1Database {
  const prepare = (sql: string) => ({
    sql,
    params: [] as unknown[],
    bind(...params: unknown[]) {
      return {...this, params};
    },
  });
  return {
    prepare,
    async batch(statements: ReturnType<typeof prepare>[]) {
      const fault = faults.d1.shift();
      if (fault) throw fault;
      return statements.map(s => {
        const results = db.prepare(s.sql).all(...(s.params as SQLInputValue[]));
        return {results, meta: {rows_read: results.length}};
      });
    },
  } as unknown as D1Database;
}

export function r2(objects: Map<string, Uint8Array>, faults: Faults) {
  return {
    async get(
      key: string,
      options?: {range?: {offset?: number; length?: number}},
    ) {
      const fault = faults.r2.shift();
      if (fault) throw fault;
      const bytes = objects.get(key);
      if (!bytes) return null;
      const offset = options?.range?.offset ?? 0;
      const length = options?.range?.length;
      let part = bytes.slice(
        offset,
        length === undefined ? undefined : offset + length,
      );
      const broken = faults.body.shift();
      const body = broken
        ? new ReadableStream<Uint8Array>({
            pull(controller) {
              if (part.length > 1) {
                controller.enqueue(part.slice(0, part.length >> 1));
                part = new Uint8Array(0);
              } else controller.error(broken);
            },
          })
        : new Blob([part]).stream();
      return {size: bytes.length, body};
    },
  } as unknown as R2Bucket;
}

const tahot = MODULES.get('tahot')!;
const divided: SourceModule = {
  source: {...tahot.source, division: 'heb-mt-1'},
  adapter: tahot.adapter,
};

/** Units of the Hebrew division: nested, linked and spanning chapters. */
export const UNITS = [
  {
    u: 'heb-mt-1:Gen.1.1',
    name: 'Creation',
    r: [['Gen.1.1', 'Gen.2.3']],
    sub: [{name: 'The first day', r: [['Gen.1.1', 'Gen.1.5']], by: 'CSS-AI'}],
    links: [{u: 'heb-mt-1:Gen.4.1', name: 'Cain and Abel', by: 'CSS-AI'}],
    by: 'CSS-AI',
  },
  {
    u: 'heb-mt-1:Gen.4.1',
    name: 'Cain and Abel',
    r: [['Gen.4.1', 'Gen.4.16']],
    // Sub-units larger than a response: the unit entry arrives in slices.
    sub: Array.from({length: 340}, (_, i) => ({
      name: `Part ${i + 1} of a synthetic outline long enough to make this unit entry larger than one response`,
      r: [['Gen.4.1', 'Gen.4.16']],
      by: 'CSS-AI',
    })),
    by: 'CSS-AI',
  },
  {
    u: 'heb-mt-1:Gen.31.43',
    name: 'Covenant at Mizpah',
    r: [['Gen.31.43', 'Gen.32.3']],
    by: 'CSS-AI',
  },
];

type Prepared = ReturnType<typeof instance>;

function insert(db: DatabaseSync, table: string, rows: object[]) {
  for (const row of rows) {
    const columns = Object.keys(row);
    db.prepare(
      `INSERT INTO ${table} (${columns}) VALUES (${columns.map(() => '?')})`,
    ).run(...(Object.values(row) as SQLInputValue[]));
  }
}

function publish(
  db: DatabaseSync,
  no: number,
  id: string,
  kind: string,
  scheme: string,
) {
  const cite = JSON.stringify({
    c: `Synthetic ${kind} source`,
    by: {SYN: 'Synthetic test data'},
    w: {A: 'Witness A', B: 'Witness B'},
  });
  db.prepare(PUBLISH).run(
    no,
    id,
    kind,
    scheme,
    null,
    cite,
    '{"name":"synthetic"}',
    '{}',
    '2026-12-18',
  );
}

/** An oversized article: paragraphs of 1 KB, about 60 KB in all. */
export const BIG = Array.from(
  {length: 60},
  (_, i) => `Paragraph ${i}. ${'word '.repeat(200)}`,
).join('\n\n');

/** A directory gap: page 0 holds John.5.1 only; page 1 spans John.5.3 to 5.5 without 5.4. */
function gapSource(t: Prepared) {
  const gap = serializeObject(
    [...Array.from({length: 200}, () => 1), 3, 5].map((v, i) => ({
      form: 'relation' as const,
      record: {
        id: `gap:${i}`,
        a: {s: 'a', n: `John.5.${v}`},
        b: {s: 'b', n: 'Gen.50.26'},
        by: 'SYN',
      },
    })),
  );
  t.evidence.objects.set('rel/syn-gap/John.ndjson', gap);
  insert(
    t.saids.db,
    'passage_ref',
    buildAidRows(
      {no: 53, id: 'syn-gap', kind: 'relation', refscheme: 'nrsva'},
      [{part: 'John', bytes: gap}],
      new Map(),
      NRSVA,
    ).passage_ref,
  );
  publish(t.saids.db, 53, 'syn-gap', 'relation', 'nrsva');
}

/**
 * Synthetic sources, built by the W4 builders, for what the short excerpts
 * cannot reach: further index pages of a dense chapter, a broad subject and a
 * frequent word, and a record larger than a response.
 */
function dense(t: Prepared) {
  const relations = Array.from({length: 450}, (_, i) => ({
    form: 'relation' as const,
    record: {
      id: `syn:${i}`,
      a: {s: 'a', n: `John.3.${(i % 36) + 1}`},
      b: {s: 'b', n: 'Gen.1.1'},
      by: 'SYN',
    },
  }));
  const rel = serializeObject(relations);
  t.evidence.objects.set('rel/syn-rel/John.ndjson', rel);
  insert(
    t.saids.db,
    'passage_ref',
    buildAidRows(
      {no: 50, id: 'syn-rel', kind: 'relation', refscheme: 'nrsva'},
      [{part: 'John', bytes: rel}],
      new Map(),
      NRSVA,
    ).passage_ref,
  );
  publish(t.saids.db, 50, 'syn-rel', 'relation', 'nrsva');
  gapSource(t);
  const articles = [
    ...Array.from({length: 120}, (_, i) => ({
      form: 'article' as const,
      record: {
        id: `note:syn-${i}`,
        k: ['subj:dense'],
        b: `Article ${i}.`,
        by: 'SYN',
      },
    })),
    {
      form: 'article' as const,
      record: {id: 'note:big', k: ['subj:big'], b: BIG, by: 'SYN'},
    },
  ];
  const art = serializeObject(articles);
  t.evidence.objects.set('art/syn-aid/p0001.ndjson', art);
  insert(
    t.saids.db,
    'entry',
    buildAidRows(
      {no: 51, id: 'syn-aid', kind: 'aid', refscheme: 'nrsva'},
      [{part: 'p0001', bytes: art}],
      new Map(),
      NRSVA,
    ).entry,
  );
  publish(t.saids.db, 51, 'syn-aid', 'aid', 'nrsva');
  const word = (i: number) => ({
    t: 'λόγος',
    lem: 'λόγος',
    ...(i % 3 ? {} : {w: ['A']}),
  });
  const text = serializeObject([
    {
      form: 'verse',
      record: {r: 'John.3.1', w: Array.from({length: 1100}, (_, i) => word(i))},
    },
  ]);
  insert(
    t.text.db,
    'search',
    buildSearchRows(52, [{chapter: 'John.3', bytes: text}]),
  );
  publish(t.text.db, 52, 'syn-text', 'text', 'syn');
  // A source with its own rules, found by one lemma only.
  const ruled = serializeObject([
    {form: 'verse', record: {r: 'Gen.1.1', w: [{t: 'ἀρχῇ', lem: 'ἀρχή'}]}},
  ]);
  insert(
    t.text.db,
    'search',
    buildSearchRows(90, [{chapter: 'Gen.1', bytes: ruled}]),
  );
  publish(t.text.db, 90, 'rahlfs', 'text', 'lxx');
}

const at = (n: string | [string, string]) => ({s: [n].flat().join('-'), n});
const note = (id: string, on: string | [string, string], more: object) => ({
  form: 'article' as const,
  record: {id: `note:${id}`, p: [at(on)], ...more, by: 'SYN'},
});
const relation = (a: string, b: string, by: string, more: object = {}) => ({
  form: 'relation' as const,
  record: {id: `${a}~${b}~${by}`, a: at(a), b: at(b), ...more, by},
});

/** Synthetic records of the sources only a study step brings together. */
const STEP_SOURCES = [
  {
    id: 'macula-greek',
    records: [
      note('syntax.John.1.1', 'John.1.1', {
        b: 'clause:\n  v: ἦν\n  s: ὁ λόγος',
        subj: [['ἦν 1:1!3', 'λόγος 1:1!5']],
        frame: [['ἦν 1:1!3', {A0: ['λόγος 1:1!5']}]],
      }),
    ],
  },
  {
    id: 'macula-hebrew',
    records: [note('syntax.Gen.1.1', 'Gen.1.1', {b: 'clause:'})],
  },
  {
    id: 'name-origins',
    records: [
      {
        form: 'article' as const,
        record: {
          id: 'strong:H7014',
          h: 'קַיִן',
          of: [{k: 'strong:H7069', w: 'קָנָה'}],
          at: ['heb-mt:Gen.4.1'],
          by: 'SYN',
        },
      },
    ],
  },
  {
    id: 'echoes',
    records: [
      note('echoes/Gen.32.1', 'Gen.32.1', {
        to: [
          // Four stronger ones without wording here.
          ...[33, 34, 35, 36].map(chapter => [
            `Gen.${chapter}.1`,
            90,
            [['Gen.32.1', `Gen.${chapter}.1`, 'אֱלֹהִים הָלַךְ', 90]],
          ]),
          [
            'Gen.4.8',
            60,
            [['Gen.32.1', 'Gen.4.8', 'אֱלֹהִים הָלַךְ', 60, 'parallel']],
          ],
        ],
      }),
      // One record on two chapters.
      note('echoes/Gen.3.24', ['Gen.3.24', 'Gen.4.8'], {
        to: [['Gen.31.55', 80, [['Gen.4.8', 'Gen.31.55', 'שָׂדֶה קוּם', 80]]]],
      }),
      note('echoes/Gen.1.1', 'Gen.1.1', {
        to: [
          // Strong, but not by what it has in Genesis 1:1.
          [
            'Gen.32.1',
            99,
            [
              ['Gen.1.1', 'Gen.32.1', 'אֱלֹהִים הָלַךְ', 9],
              ['Gen.1.3', 'Gen.32.2', 'אָמַר רָאָה', 90],
            ],
          ],
          ['Gen.31.55', 90, [['Gen.1.1', 'Gen.31.55', 'אֶ֫רֶץ בָּרָא', 90]]],
          ['Gen.4.8', 60, [['Gen.1.1', 'Gen.4.8', 'שָׂדֶה בָּרָא', 60]]],
          // Within the passage when both are asked, and another verse of this side.
          ['Gen.4.9', 95, [['Gen.1.2', 'Gen.4.9', 'רוּחַ מַי', 95]]],
        ],
      }),
    ],
  },
  {
    id: 'echoes-nt',
    records: [
      note('echoes-nt/John.1.1', 'John.1.1', {
        to: [
          ['Mark.12.14', 70, [['John.1.1', 'Mark.12.14', 'λόγος θεός', 70]]],
        ],
      }),
    ],
  },
  {
    id: 'ubs-realia',
    records: [note('ubs-realia/sky', 'Gen.1.1', {h: 'Sky', b: 'Long text.'})],
  },
  {
    id: 'quotations',
    records: [
      relation('John.1.1', 'Gen.1.1', 'CSS', {
        t: 'quotation',
        ev: [['John.1.1', 'Gen.1.1', 'ἐν ἀρχή']],
      }),
      relation('John.1.1', 'Gen.4.8', 'CSS', {
        t: 'lead',
        ev: [['John.1.1', 'Gen.4.8', 'λόγος']],
      }),
      relation('John.1.1', 'Gen.31.55', 'CSS', {t: 'lead'}),
      // A side in the text's own numbering: reader verse Gen.31.55.
      relation('Mark.12.14', 'heb-mt:Gen.32.1', 'CSS', {t: 'lead'}),
    ],
  },
  {
    id: 'step-ot-parallels',
    records: [relation('Gen.4.8', 'Gen.1.1', 'STEP')],
  },
  {
    id: 'catss',
    records: [
      relation('Gen.1.1', 'Gen.1.1', 'CATSS', {
        ev: [
          ['ב/ראשׁית', 'ἐν ἀρχῇ'],
          ['--+', 'τὸ'],
          ['ו/שׁבתי =ו/שׁבת/י =v', 'καὶ τὸ κατοικεῖν με'],
          ['ה/ארץ', '---'],
          ['ב/מלך =%p', 'ἐπὶ βασιλέως'],
          ['שׁבט =@', 'σκῆπτρον'],
          ['רב =@ריב', 'διακρίνει'],
          ['ו/מלך', '---'],
          ['אב', '---'],
          ['אם', '--- ?'],
          ['ה/ארץ', '---'],
          ['אב', 'πατήρ'],
          ['אם', '---'],
          ['--+', 'καὶ'],
          ['--+', 'εἶπεν'],
          ['מלכ/א ,,a', "--- ''"],
          ['ענה ,,a', "--- ''"],
          ['אב =אם', '---'],
          ['מלך', '---'],
          ['שׁבר =%vap <q1a>', 'συνετρίβησαν'],
          ['מ/אישׁ <sp>', 'ἐκ τοῦ ἀνδρὸς αὐτῆς'],
          ['ישׁוב =%vap .m', 'ἀποδοθήσεται'],
          ['תכן =%vpa @כון', 'ἑτοιμάζων'],
          ['שׁלשׁים =+', 'ἑκατὸν'],
          ['טוב', 'καλός {later}'],
        ],
      }),
    ],
  },
];

function stepSources(t: Prepared) {
  const hebrew = new TextDecoder()
    .decode(t.evidence.objects.get('schemes/heb-mt/Gen.ndjson'))
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line) as MapLine);
  STEP_SOURCES.forEach(({id, records}, i) => {
    const no = 100 + i;
    const relations = records[0].form === 'relation';
    const kind = relations ? 'relation' : 'aid';
    const bytes = serializeObject(records as never);
    t.evidence.objects.set(
      `${relations ? 'rel' : 'art'}/${id}/p0001.ndjson`,
      bytes,
    );
    const rows = buildAidRows(
      {no, id, kind, refscheme: 'nrsva'},
      [{part: 'p0001', bytes}],
      new Map([['heb-mt', hebrew]]),
      NRSVA,
    );
    insert(t.saids.db, 'passage_ref', rows.passage_ref);
    insert(t.saids.db, 'entry', rows.entry ?? []);
    publish(t.saids.db, no, id, kind, 'nrsva');
  });
}

/** A book in the text's own numbering only, and one with a verse that has no reader verse. */
export const SEPTUAGINT = {
  'Sir.1': [
    ['1', 'σοφία', 'strong:G4678', 'N-NSF'],
    ['2', 'λόγος', 'strong:G3056', 'N-NSM'],
    ['3', 'λόγος', 'strong:G3056', 'N-NSM'],
    ['4', 'ἔκτισεν', 'strong:G2936', 'V-AAI3S'],
  ],
  'PssSol.17': [
    ['1', 'κύριε', 'strong:G2962', 'N-VSM'],
    ['2', 'θεός', 'strong:G2316', 'N-NSM'],
  ],
};

function septuagint(t: Prepared) {
  const map = [
    {n: 'Sir.1.3', r: null},
    {n: 'PssSol.17.1', r: null},
    {n: 'PssSol.17.2', r: null},
  ];
  const parts = Object.entries(SEPTUAGINT).map(([chapter, verses]) => ({
    chapter,
    bytes: serializeObject(
      verses.map(([v, word, l, m]) => ({
        form: 'verse',
        record: {
          r: `${chapter}.${v}`,
          w: [{t: word, l: [l], m: `morph-grk:${m}`}],
        },
      })) as never,
    ),
  }));
  for (const {chapter, bytes} of parts) {
    const book = chapter.split('.')[0];
    t.evidence.objects.set(textKey('rahlfs', chapter), bytes);
    t.evidence.objects.set(
      `schemes/lxx/${book}.ndjson`,
      new TextEncoder().encode(
        map
          .filter(({n}) => n.startsWith(book))
          .map(line => `${JSON.stringify(line)}\n`)
          .join(''),
      ),
    );
  }
  insert(
    t.text.db,
    'passage',
    buildPassageRows({sourceNo: 90, parts, map, list: NRSVA}),
  );
  insert(t.text.db, 'search', buildSearchRows(90, parts));
}

/** Articles and uses beside those of the excerpts: a name, a word's relatives and a second sense letter. */
function supplements(t: Prepared) {
  const add = (id: string, records: object[]) => {
    const {source_no: no, kind} = t.saids.db
      .prepare('SELECT source_no, kind FROM source WHERE id = ?')
      .get(id) as {source_no: number; kind: string};
    const bytes = serializeObject(
      records.map(record => ({form: 'article', record})) as never,
    );
    t.evidence.objects.set(`art/${id}/x0001.ndjson`, bytes);
    const {entry} = buildAidRows(
      {no, id, kind, refscheme: 'nrsva'} as never,
      [{part: 'x0001', bytes}],
      new Map(),
      NRSVA,
    );
    insert(t.saids.db, 'entry', entry);
  };
  add('tipnr', [{id: 'strong:H7014B', h: 'Cain', b: 'A man', by: 'STEP'}]);
  const {source_no} = t.text.db
    .prepare("SELECT source_no FROM source WHERE id = 'tahot'")
    .get() as {source_no: number};
  const bytes = serializeObject([
    {
      form: 'verse',
      record: {
        r: 'Gen.4.8',
        w: [
          {t: 'a', l: ['strong:H1254B']},
          {t: 'b', l: ['strong:H1254v']},
        ],
      },
    },
  ]);
  insert(
    t.text.db,
    'search',
    buildSearchRows(source_no, [{chapter: 'Gen.4', bytes}]),
  );
}

const AIDS = [
  'tbesh',
  'tbesg',
  'tehmc',
  'tegmc',
  'tflsj',
  'bdb',
  'ubs-hebrew',
  'tipnr',
  'uw-tw',
];

/** A correction of the name of one form. */
const CORRECTED = {
  file: 'corrections',
  lines: [
    {
      at: 'morph-grk:PREP',
      field: 'h',
      reads: 'Preposition',
      proposes: 'Synthetic name',
      note: 'A synthetic correction.',
      by: 'CSS-AI',
    },
  ],
} as const;

/** Prepare, check and index every pilot source as Maintenance does. */
async function prepareAll(t: Prepared) {
  const steps = async (id: string, ...ops: string[]) => {
    for (const op of ops)
      await t.step(
        op as never,
        id,
        (op === 'register' ? {admission: ADMISSION} : {}) as never,
      );
  };
  await t.step('register', 'tahot', {admission: ADMISSION});
  await t.step('acquire', 'tahot', firstInput('tahot'));
  await t.step('scheme', undefined, {
    scheme: 'heb-mt',
    name: 'Hebrew (TAHOT)',
    basis: 'TAHOT',
    tok: 'step-heb',
    from: 'tahot',
  });
  await t.step('division', undefined, {
    division: 'heb-mt-1',
    units: UNITS,
    scheme: 'heb-mt',
    basis: 'test',
    books: ['Gen'],
  });
  await steps('tahot', 'prepare', 'check', 'index');
  await t.step('register', 'tagnt', {admission: ADMISSION});
  const [greek] = firstInput('tagnt').files;
  // Explicit fixture declarations preserve the citation and count sizes used by the continuation tests.
  const witnesses = Object.keys(MODULES.get('tagnt')!.source.cite.w ?? {});
  const editions = witnesses
    .map(witness => `${witness}=Fixture declaration`)
    .join('; ');
  t.web.routes.set(
    greek.url,
    () =>
      new Response(
        `Editions\t${editions}\n` +
          new TextDecoder().decode(fixture('tagnt-excerpt.txt')),
      ),
  );
  await t.step('acquire', 'tagnt', firstInput('tagnt'));
  await t.step('scheme', undefined, {
    scheme: 'grk-na',
    name: 'Greek (TAGNT)',
    basis: 'TAGNT',
    tok: 'step-grk',
    from: 'tagnt',
  });
  await steps('tagnt', 'prepare', 'check', 'index');
  for (const id of AIDS) {
    await steps(id, 'register', 'acquire');
    if (id === 'tegmc') await t.step('record', id, CORRECTED);
    await steps(id, 'prepare', 'check', 'index');
  }
  await steps('uw-tn', 'register');
  await t.step('acquire', 'uw-tn', notesInputs);
  await t.step('scheme', undefined, notesScheme);
  await steps('uw-tn', 'prepare', 'check', 'index');
  await steps('openbible-xrefs', 'register', 'acquire');
  await t.step('scheme', undefined, {
    scheme: 'eng-openbible',
    name: 'OpenBible.info English numbering',
    basis: 'OpenBible labels against NRSVA',
    tok: 'none',
    set: [
      {n: '2Cor.13.12', r: '2Cor.13.12', by: 'CSS-AI'},
      {n: '2Cor.13.13', r: '2Cor.13.12', by: 'CSS-AI'},
      {n: '2Cor.13.14', r: '2Cor.13.13', by: 'CSS-AI'},
    ],
  });
  await steps('openbible-xrefs', 'prepare', 'check', 'index');
  dense(t);
  stepSources(t);
  septuagint(t);
  supplements(t);
}

/** The collection prepared and indexed, with tool calls over local D1 and R2. */
export async function collection() {
  const t = instance(new Map([...FIXTURE_MODULES, ['tahot', divided]]));
  await prepareAll(t);
  const faults: Faults = {d1: [], r2: [], body: []};
  const logs: Record<string, unknown>[] = [];
  const deps = (bounds: Partial<Bounds> = {}): Deps => ({
    text: d1(t.text.db, faults),
    saids: d1(t.saids.db, faults),
    evidence: r2(t.evidence.objects, faults),
    bounds,
    log: line => logs.push(line),
  });
  /** One tool call: the parsed result, whether it failed, and its size. */
  const call = async (
    name: Name,
    args: unknown,
    bounds: Partial<Bounds> = {},
  ) => {
    const result = (await tool(deps(bounds), name, GUIDANCE)(args)) as {
      content: {text: string}[];
      isError?: boolean;
    };
    const text = result.content.at(-1)!.text;
    const size = result.content.reduce(
      (sum, item) => sum + Buffer.byteLength(item.text),
      0,
    );
    const max = {...BOUNDS, ...bounds}.MAX_RESULT_BYTES;
    assert.ok(size <= max, `response of ${size} bytes exceeds ${max}`);
    return {
      body: JSON.parse(text) as Json,
      error: result.isError === true,
      text,
      preface: result.content.length > 1 ? result.content[0].text : undefined,
    };
  };
  /** Follow `next` to the end; every response must succeed. */
  const follow = async (
    name: Name,
    args: unknown,
    bounds: Partial<Bounds> = {},
  ) => {
    const responses: Json[] = [];
    let next: unknown = args;
    for (let i = 0; i < 500; i++) {
      const {body, error} = await call(name, next, bounds);
      assert.ok(!error, JSON.stringify(body));
      responses.push(body);
      if (!body.next) return responses;
      next = {cursor: body.next};
    }
    throw new Error('next did not end');
  };
  return {t, faults, logs, deps, call, follow};
}

export type Collection = Awaited<ReturnType<typeof collection>>;
