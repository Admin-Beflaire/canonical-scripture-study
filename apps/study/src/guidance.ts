/**
 * Study guidance delivery (Study Guidance §2.2): the pointer as the
 * `instructions` of `initialize`; `guidance`, returning the core; one guide
 * tool per kind of work, returning its method and a ticket; `guide_reading`,
 * exchanging tickets for the codes of evidence calls; the shared guide tools;
 * and the gate that every evidence call passes with `work` and `code`. The
 * texts are the files of `apps/study/guidance/`, bundled by `guidance-files.ts` and supplied by
 * the Worker's entry point.
 */
import {z} from 'zod';
import {guidanceCode} from '@css/platform/src/index.ts';

/** The kinds of work, one method file each under `guidance/methods/`. */
export const TOPICS = [
  'translation',
  'word-study',
  'exegesis',
  'comparison',
  'theme',
  'doctrine',
  'character',
  'tensions',
] as const;
export type Topic = (typeof TOPICS)[number];

/** The sources with their own rules, one file each under `guidance/sources/`. */
export const SOURCE_RULES = [
  'bdb',
  'bible-quotations',
  'catss',
  'josephus',
  'macula-greek',
  'macula-hebrew',
  'openbible-xrefs',
  'rahlfs',
  'step-ot-in-nt',
  'step-ot-parallels',
  'tbesg',
  'tbesh',
  'tegmc',
  'tehmc',
  'tflsj',
  'tipnr',
  'tyndale-dictionary',
  'tyndale-notes',
  'ubs-realia',
  'uw-tn',
  'uw-tw',
] as const;
export type RuledSource = (typeof SOURCE_RULES)[number];

/** What each source is for, as `sources` says it (Study Guidance §2.7). */
export const SOURCE_USES: Readonly<Record<string, string>> = {
  tahot: 'Hebrew and Aramaic text of the Old Testament',
  tagnt: 'Greek text of the New Testament, with its witnesses',
  rahlfs: 'Greek Old Testament (Septuagint)',
  tbesh: 'brief Hebrew lexicon: the words of a verse',
  tbesg: 'brief Greek lexicon: the words of a verse',
  bdb: 'full Hebrew lexicon: a word in depth',
  tflsj: 'full Greek lexicon, mostly classical use: a word in depth',
  tehmc: 'Hebrew morphology codes',
  tegmc: 'Greek morphology codes',
  tipnr: 'who and where: people and places',
  'uw-tw': 'biblical terms and names explained',
  'uw-tn': "translators' notes on a verse",
  'tyndale-dictionary': 'Bible dictionary: background on a subject',
  'tyndale-notes': 'study Bible notes and introductions: interpretation',
  'ubs-realia': 'animals, plants and things the Bible names',
  josephus: 'first-century Jewish historian, Greek and English',
  catss: 'which Greek words render which Hebrew words',
  'macula-hebrew': 'grammar of a Hebrew verse: clauses, who is meant',
  'macula-greek': 'grammar of a Greek NT verse: clauses, who is meant',
  'step-ot-in-nt': 'Old Testament quoted or alluded to in the New',
  'bible-quotations': 'two more lists of Old Testament use in the New',
  'step-ot-parallels': 'parallel Old Testament passages',
  'openbible-xrefs': 'thematic cross references',
  'character-study': "God's character, read with `character:reference`",
};

export const isRuled = (id: string): id is RuledSource =>
  (SOURCE_RULES as readonly string[]).includes(id);

/** The line in `rules` of results that involve a source with rules (Study Guidance §2.7). */
export const rulesPointer = (id: RuledSource) =>
  `Before using ${id}, call \`guidance\` with \`sources\` ["${id}"] if its result is not in this conversation.`;

/** The shared guide tools and the file each returns. */
export const SHARED = {
  guide_context: {
    file: 'context',
    description:
      'How to read a text in its world, form, book, story and canon. Call before you explain or interpret.',
  },
  guide_words: {
    file: 'words',
    description:
      'Word meaning, key terms and fixed renderings. Call before you translate or explain a word that changes the sense.',
  },
  guide_websites: {
    file: 'websites',
    description:
      'The only websites that may be consulted. Call before you look anything up outside Study.',
  },
  guide_check: {
    file: 'check',
    description:
      'How to check conclusions already made and show how interpretations were judged.',
  },
  guide_gods_character: {
    file: 'godsCharacter',
    description:
      "Rules for interpreting in the light of God's character. Call before you interpret.",
  },
  guide_variants: {
    file: 'variants',
    description: 'How to weigh variants. Call where witnesses differ.',
  },
  guide_interpretations: {
    file: 'interpretations',
    description:
      'How to form, compare and weigh interpretations. Call before you interpret.',
  },
} as const;

/** The tool that gives the method of a kind of work. */
export const guideName = (topic: Topic) => `guide_${topic.replace('-', '_')}`;

/** What each kind of work is for, as its tool describes itself. */
export const PURPOSES: Readonly<Record<Topic, string>> = {
  translation: 'translating a passage',
  'word-study': 'the meaning and use of a word or form',
  exegesis: 'what a passage means in its context',
  comparison:
    'witnesses of one passage, or parallels, quotations and related accounts',
  theme: 'a theme traced through Scripture',
  doctrine: 'a doctrinal claim and its premises',
  character: 'who God is',
  tensions: 'passages that appear to conflict',
};

/**
 * The guidance texts: `core`, `reading`, `tools`, `presentation` and the files
 * of the shared tools, the method of each kind of work under its name, its
 * layout in `layouts`, and the rules of each source in `sources`.
 */
export type Guidance = Readonly<
  Record<
    | 'core'
    | 'reading'
    | 'tools'
    | 'presentation'
    | 'godsCharacter'
    | 'variants'
    | 'interpretations'
    | 'context'
    | 'words'
    | 'websites'
    | 'check'
    | Topic,
    string
  > & {
    layouts: Record<Topic, string>;
    sources: Record<RuledSource, string>;
  }
>;

export const INSTRUCTIONS =
  'Canonical Scripture Study: evidence from Scripture in its original languages, with study aids. ' +
  'Never answer a question about the Bible or what it teaches, Christian doctrine included, from memory alone: call `guidance` for the rules, then the guide tool of each kind of work the question involves, call the tools its result names, and read with these tools the passages the answer rests on. Guidance and passages still in your context need not be fetched again. ' +
  'Every evidence call carries `work` and the `code` that `guide_reading` gives for it.';

export const POINTER =
  'Needs `work` and its `code` from `guide_reading`; call `guidance` first if the guidance is not in this conversation. ';

export const GUIDANCE_DESCRIPTION =
  'Start here: the fixed rules of Bible study and which guide tool to call for the question. Call it before you answer a question about the Bible or what it teaches, Christian doctrine included, unless it is still in your context. ' +
  'With sources, returns only the rules of those sources; results that involve such a source point to them in `rules`.';

const distinct = <const T extends readonly string[]>(values: T) =>
  z
    .array(z.enum(values))
    .min(1)
    .max(values.length)
    .refine(list => new Set(list).size === list.length, 'distinct values');

export const guidanceSchema = z.strictObject({
  sources: distinct(SOURCE_RULES).optional(),
});
export const noArguments = z.strictObject({});
export const readingSchema = z.strictObject({
  tickets: z.array(z.string()).min(1).max(TOPICS.length),
});
export const presentationSchema = z.strictObject({work: distinct(TOPICS)});

/** The evidence-call arguments the gate checks and removes. */
export const gateShape = {
  work: z.enum(TOPICS),
  code: z.string(),
};

/**
 * The tool guidance for the given kinds of work: the introduction of
 * `tools.md` and each section whose `Kinds:` line names one of them or `all`,
 * in file order and without the `Kinds:` lines. Throws on a section without a
 * valid `Kinds:` line, so a malformed file fails every test.
 */
export function toolsFor(guidance: Guidance, work: readonly Topic[]) {
  const [intro, ...sections] = guidance.tools.split(/^(?=## )/m);
  const kept = sections.flatMap(section => {
    const [heading, kinds, ...body] = section.split('\n');
    const names = (kinds ?? '').match(/^Kinds: (.+)$/)?.[1].split(', ') ?? [];
    if (!names.length || !names.every(n => n === 'all' || isTopic(n)))
      throw new Error(`tools.md: ${heading} needs a valid Kinds line`);
    return names.includes('all') || work.some(t => names.includes(t))
      ? [[heading, ...body].join('\n')]
      : [];
  });
  return intro + kept.join('');
}

const isTopic = (name: string): name is Topic =>
  (TOPICS as readonly string[]).includes(name);

/** The kinds of work whose method a kind uses as part of its own. */
const USES: Partial<Record<Topic, Topic>> = {
  exegesis: 'translation',
  comparison: 'translation',
  doctrine: 'theme',
};

/** The method topics the given kinds of work receive, in the order of the kinds. */
export function methodsFor(work: readonly Topic[]) {
  return TOPICS.filter(t => work.includes(t) || work.some(w => USES[w] === t));
}

type Marks = Record<Topic, {code: string; ticket: string}>;
const marks = new WeakMap<Guidance, Promise<Marks>>();

/**
 * The ticket and the code of each kind of work, computed once per guidance
 * object. The ticket covers the method of the kind; the code covers its tool
 * guidance, the reading guidance and its method.
 */
export function guidanceMarks(guidance: Guidance) {
  let found = marks.get(guidance);
  if (!found) {
    found = Promise.all(
      TOPICS.map(async t => ({
        ticket: `${t}:${await guidanceCode(`ticket ${t}`, '', guidance[t])}`,
        code: await guidanceCode(
          t,
          toolsFor(guidance, methodsFor([t])),
          [guidance.reading, ...methodsFor([t]).map(m => guidance[m])].join(
            '\n',
          ),
        ),
      })),
    ).then(
      values =>
        Object.fromEntries(TOPICS.map((t, i) => [t, values[i]])) as Marks,
    );
    marks.set(guidance, found);
  }
  return found;
}

export async function guidanceCodes(guidance: Guidance) {
  const all = await guidanceMarks(guidance);
  return Object.fromEntries(TOPICS.map(t => [t, all[t].code])) as Record<
    Topic,
    string
  >;
}

const failure = (code: string, message: string) => ({
  content: [
    {type: 'text' as const, text: JSON.stringify({error: {code, message}})},
  ],
  isError: true as const,
});

const success = (parts: string[]) => ({
  content: [
    {
      type: 'text' as const,
      text: `${parts.map(p => p.trimEnd()).join('\n\n')}\n`,
    },
  ],
  isError: false,
});

/** One guide tool: its name, description, input and the text it returns. */
export interface GuideTool {
  name: string;
  description: string;
  schema: z.ZodType;
  result: (raw: unknown) => Promise<{
    content: {type: 'text'; text: string}[];
    isError: boolean;
  }>;
}

function guideTool<T>(
  name: string,
  description: string,
  schema: z.ZodType<T>,
  expected: string,
  parts: (args: T) => Promise<string[] | string>,
): GuideTool {
  return {
    name,
    description,
    schema,
    async result(raw) {
      const parsed = schema.safeParse(raw ?? {});
      if (!parsed.success) return failure('invalid_input', expected);
      const found = await parts(parsed.data);
      return typeof found === 'string'
        ? failure('invalid_input', found)
        : success(found);
    },
  };
}

/** The kinds whose layout `guide_presentation` returns for the given kinds. */
const LAYOUTS: Partial<Record<Topic, Topic>> = {
  exegesis: 'translation',
  comparison: 'translation',
};

/** The guide tools, `guidance` first. */
export function guideTools(guidance: Guidance): GuideTool[] {
  return [
    guideTool(
      'guidance',
      GUIDANCE_DESCRIPTION,
      guidanceSchema,
      `sources: a list of distinct sources with rules from ${SOURCE_RULES.join(', ')}, or no argument`,
      async ({sources}) =>
        sources
          ? SOURCE_RULES.filter(id => sources.includes(id)).map(
              id => guidance.sources[id],
            )
          : [guidance.core],
    ),
    ...TOPICS.map(t =>
      guideTool(
        guideName(t),
        `The method for ${PURPOSES[t]}, and the tools to call next.`,
        noArguments,
        'no arguments',
        async () => [
          guidance[t],
          `## Ticket\n\nPass to \`guide_reading\`: \`${(await guidanceMarks(guidance))[t].ticket}\``,
        ],
      ),
    ),
    guideTool(
      'guide_reading',
      'How to read the text and use the evidence tools. Takes the tickets of guide tools and gives the code of each kind of work for evidence calls.',
      readingSchema,
      'tickets: the tickets given by the guide tools of the kinds of work',
      async ({tickets}) => {
        const all = await guidanceMarks(guidance);
        const work = TOPICS.filter(t => tickets.includes(all[t].ticket));
        if (work.length !== new Set(tickets).size)
          return 'a ticket is not current: call the guide tool of that kind of work again';
        return [
          'If you have not read `guidance` in this conversation, call it now.',
          toolsFor(guidance, methodsFor(work)),
          guidance.reading,
          '## Guidance codes\n\n' +
            'Pass `work` and its `code` with every evidence call. Keep a code only together with this guidance.\n\n' +
            work.map(t => `- ${t}: \`${all[t].code}\``).join('\n'),
        ];
      },
    ),
    ...Object.entries(SHARED).map(([name, {file, description}]) =>
      guideTool(name, description, noArguments, 'no arguments', async () => [
        guidance[file],
      ]),
    ),
    guideTool(
      'guide_presentation',
      'The binding presentation rules and the answer layout of each kind of work. Call just before you write.',
      presentationSchema,
      `work: a list of distinct kinds of work from ${TOPICS.join(', ')}`,
      async ({work}) => {
        const wanted = TOPICS.filter(
          t => work.includes(t) || work.some(w => LAYOUTS[w] === t),
        );
        return [guidance.presentation, ...wanted.map(t => guidance.layouts[t])];
      },
    ),
  ];
}

/**
 * Check `work` and `code` of an evidence call before anything else. Returns
 * the remaining arguments, or the `guidance` failure, which never states a code.
 */
export async function gate(
  guidance: Guidance,
  raw: unknown,
): Promise<
  {args: Record<string, unknown>} | {refused: ReturnType<typeof failure>}
> {
  const {work, code, ...args} = (
    raw && typeof raw === 'object' ? raw : {}
  ) as Record<string, unknown>;
  const kind = TOPICS.find(t => t === work);
  if (kind && code === (await guidanceCodes(guidance))[kind]) return {args};
  const request = kind
    ? `\`${guideName(kind)}\``
    : `the guide tool of each kind of work of this question (${TOPICS.map(guideName).join(', ')})`;
  return {
    refused: failure(
      'guidance',
      `Call ${request}, then \`guide_reading\` with its ticket, and repeat this call with \`work\` and the \`code\` given there.`,
    ),
  };
}

/** True when an `entries` call names a key of the study of God's character. */
export function namesCharacter(name: string, args: Record<string, unknown>) {
  return (
    name === 'entries' &&
    Array.isArray(args.keys) &&
    args.keys.some(k => typeof k === 'string' && k.startsWith('character:'))
  );
}
