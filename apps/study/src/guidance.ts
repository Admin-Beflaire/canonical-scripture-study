/**
 * Study guidance delivery (Study Guidance §2.2): the pointer as the
 * `instructions` of `initialize`, the `guidance` tool returning the core, the
 * methods of the requested kinds of work and their codes, and the gate that
 * every evidence call passes with `work` and `code`. The texts are the files
 * of `apps/study/guidance/`, bundled by `guidance-files.ts` and supplied by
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

/**
 * The guidance texts: `study` is `study.md`, `tools` is `tools.md`,
 * `method` is `method.md`, `characterUse` is `character-use.md`, each topic `methods/<topic>.md` and
 * `sources` holds each `sources/<id>.md`.
 */
export type Guidance = Readonly<
  Record<'study' | 'tools' | 'method' | 'characterUse' | Topic, string> & {
    sources: Record<RuledSource, string>;
  }
>;

export const INSTRUCTIONS =
  'Canonical Scripture Study: evidence from Scripture in its original languages, with study aids. ' +
  'Never answer a question about the Bible or what it teaches, Christian doctrine included, from memory alone: call `guidance` with `core: true` and the kinds of work the question involves, follow it, and read with these tools the passages the answer rests on. Guidance and passages still in your context need not be fetched again. ' +
  'Every evidence call carries `work` and the `code` that result gives for it. ' +
  'If the guidance of a kind of work is no longer in this conversation, call `guidance` for that kind again.';

export const POINTER =
  'Needs `work` and its `code` from `guidance`; call `guidance` first if its result is not in this conversation. ';

export const GUIDANCE_DESCRIPTION =
  'Study guidance: how to study Scripture with these tools. Call it before you answer a question about the Bible or what it teaches, Christian doctrine included, unless the guidance of its kinds of work is still in your context. Returns the core guidance with core: true (first call of a study), the guidance for each requested kind of work, and the code that evidence calls for that kind need. ' +
  'With sources, returns the rules of those sources; results that involve such a source point to them in `rules`. work or sources is required.';

const distinct = <const T extends readonly string[]>(values: T) =>
  z
    .array(z.enum(values))
    .min(1)
    .max(values.length)
    .refine(list => new Set(list).size === list.length, 'distinct values')
    .optional();

export const guidanceSchema = z
  .strictObject({
    work: distinct(TOPICS),
    core: z.boolean().optional(),
    sources: distinct(SOURCE_RULES),
  })
  .refine(args => args.work ?? args.sources, 'work or sources');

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

const codes = new WeakMap<Guidance, Promise<Record<Topic, string>>>();

/** The code of each kind of work, computed once per guidance object. */
export function guidanceCodes(guidance: Guidance) {
  let found = codes.get(guidance);
  if (!found) {
    found = Promise.all(
      TOPICS.map(t =>
        guidanceCode(
          t,
          toolsFor(guidance, methodsFor([t])),
          [guidance.method, ...methodsFor([t]).map(m => guidance[m])].join(
            '\n',
          ),
        ),
      ),
    ).then(
      values =>
        Object.fromEntries(TOPICS.map((t, i) => [t, values[i]])) as Record<
          Topic,
          string
        >,
    );
    codes.set(guidance, found);
  }
  return found;
}

const failure = (code: string, message: string) => ({
  content: [
    {type: 'text' as const, text: JSON.stringify({error: {code, message}})},
  ],
  isError: true as const,
});

/** The text the `guidance` tool returns for its arguments, or an `invalid_input` failure. */
export async function guidanceResult(guidance: Guidance, raw: unknown) {
  const parsed = guidanceSchema.safeParse(raw ?? {});
  if (!parsed.success)
    return failure(
      'invalid_input',
      `work: a list of distinct kinds of work from ${TOPICS.join(', ')}; core: true for the core guidance; sources: a list of distinct sources with rules from ${SOURCE_RULES.join(', ')}; work or sources is required`,
    );
  const {core, work: kinds = [], sources = []} = parsed.data;
  const all = await guidanceCodes(guidance);
  const work = TOPICS.filter(t => kinds.includes(t));
  const text = [
    ...(core ? [guidance.study.trimEnd()] : []),
    ...(work.length
      ? [
          toolsFor(guidance, methodsFor(work)).trimEnd(),
          guidance.method.trimEnd(),
        ]
      : []),
    ...methodsFor(work).map(t => guidance[t].trimEnd()),
    ...SOURCE_RULES.filter(id => sources.includes(id)).map(id =>
      guidance.sources[id].trimEnd(),
    ),
    ...(work.length
      ? [
          '## Guidance codes\n\n' +
            'Pass `work` and its `code` with every evidence call. Keep a code only together with this guidance; if it is no longer in your context, request that kind of work again.\n\n' +
            work.map(t => `- ${t}: \`${all[t]}\``).join('\n'),
        ]
      : []),
  ].join('\n\n');
  return {
    content: [{type: 'text' as const, text: `${text}\n`}],
    isError: false,
  };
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
    ? `\`work\` ["${kind}"]`
    : `\`work\` naming the kinds of work of this question (${TOPICS.join(', ')})`;
  return {
    refused: failure(
      'guidance',
      `Call \`guidance\` with ${request} and repeat this call with \`work\` and the \`code\` given at the end of its result.`,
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
