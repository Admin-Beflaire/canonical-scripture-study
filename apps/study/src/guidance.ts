/**
 * Study guidance delivery (Study Guidance §2.2): the pointer as the
 * `instructions` of `initialize`; `guidance`, returning the method, the tool
 * guidance and the code of evidence calls; the other guide tools; the texts,
 * questions and next-step lines of `study`; and the gate every evidence call
 * passes with `code`. The texts are the files of `apps/study/guidance/`,
 * bundled by `guidance-files.ts` and supplied by the Worker's entry point.
 */
import {z} from 'zod';
import {guidanceCode} from '@css/platform/src/index.ts';
import {creditsEnd} from './credits.ts';
import {tailOf, type Tail} from './envelope.ts';

/** The kinds of study, and the steps of each in order. */
const BASIC = ['text', 'setting', 'meaning', 'conclude'] as const;
/** The steps on top of a finished translation; an explanation gives them in lessons. */
const LESSONS = ['whole', 'scripture', 'beside', 'line', 'conclude'] as const;
const PASSAGE = ['whole', 'scripture', 'conclude'] as const;
const EVERY = [
  'text',
  'setting',
  'meaning',
  'whole',
  'scripture',
  'beside',
  'line',
  'conclude',
] as const;
export const STEPS = {
  translation: BASIC,
  comparison: BASIC,
  word: ['text', 'meaning', 'conclude'],
  explanation: LESSONS,
  guided: PASSAGE,
} as const;
export type Kind = keyof typeof STEPS;
export type Step = (typeof EVERY)[number];
export const KINDS = Object.keys(STEPS) as Kind[];
export const ALL_STEPS: readonly Step[] = EVERY;

/** The kinds that interpret: they begin from a finished translation, and need the reference on God's character. */
export const INTERPRETS: readonly Kind[] = ['explanation', 'guided'];

/** The steps whose text a kind has of its own, under `guidance/steps/<kind>/`. */
export const OWN_STEPS = [
  'translation/meaning',
  'translation/conclude',
  'comparison/text',
  'comparison/conclude',
  'word/text',
  'word/meaning',
  'word/conclude',
  'explanation/scripture',
  'guided/conclude',
] as const;
type OwnStep = (typeof OWN_STEPS)[number];

/** What `guide_presentation` lays out: a kind of study, a guided study as a whole, or existing views. */
export const LAYOUTS = [...KINDS, 'views'] as const;
type Layout = (typeof LAYOUTS)[number];

/** The rounds of `guide_wisdom` in order, one file each under `guidance/wisdom/`. */
export const ROUNDS = ['purpose', 'heart', 'cases', 'test'] as const;
export type Round = (typeof ROUNDS)[number];

/** The sources with their own rules, one file each under `guidance/sources/`. */
export const SOURCE_RULES = [
  'bdb',
  'bible-quotations',
  'catss',
  'echoes',
  'echoes-nt',
  'josephus',
  'macula-greek',
  'macula-hebrew',
  'name-origins',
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
  'ubs-realia',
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
  'name-origins':
    'what a Hebrew name is built from, and where the text explains it',
  'ubs-realia': 'animals, plants and things the Bible names',
  josephus: 'first-century Jewish historian, Greek and English',
  catss: 'which Greek words render which Hebrew words',
  'macula-hebrew': 'grammar of a Hebrew verse: clauses, who is meant',
  'macula-greek': 'grammar of a Greek NT verse: clauses, who is meant',
  'step-ot-in-nt': 'Old Testament quoted or alluded to in the New',
  'bible-quotations': 'two more lists of Old Testament use in the New',
  'step-ot-parallels': 'parallel Old Testament passages',
  echoes:
    'Old Testament passages where the same less common words return together',
  'echoes-nt':
    'New Testament passages where the same less common words return together',
  'openbible-xrefs': 'thematic cross references',
  'character-study': "God's character, read with `guide_gods_character`",
};

export const isRuled = (id: string): id is RuledSource =>
  (SOURCE_RULES as readonly string[]).includes(id);

/** The line in `rules` of results that involve a source with rules (Study Guidance §2.7). */
export const rulesPointer = (id: RuledSource) =>
  `Before using ${id}, call \`guidance\` with \`sources\` ["${id}"] if its result is not in this conversation.`;

type File =
  | 'core'
  | 'tools'
  | 'godsCharacter'
  | 'points'
  | 'search'
  | 'thing'
  | 'plan'
  | 'check'
  | 'conclusion'
  | 'studyFile'
  | 'views'
  | 'variants'
  | 'websites'
  | 'presentation';

/**
 * The guidance texts: the files at the top of `guidance/`, the text of each
 * step, the texts a kind has of its own, the layouts and the source rules.
 */
export type Guidance = Readonly<Record<File, string>> & {
  readonly steps: Readonly<Record<Step, string>>;
  readonly own: Readonly<Record<OwnStep, string>>;
  readonly wisdom: Readonly<Record<Round, string>>;
  readonly layouts: Readonly<Record<Layout, string>>;
  readonly sources: Readonly<Record<RuledSource, string>>;
};

export const INSTRUCTIONS =
  'Canonical Scripture Study: evidence from Scripture in its original languages, with study aids. ' +
  'Never answer a question about the Bible or what it teaches, Christian doctrine included, from memory alone: call `guidance` first, then study the passages the answer rests on with `study`, step by step. Guidance and passages still in your context need not be fetched again. ' +
  'Every evidence call carries the `code` that `guidance` gives.';

export const POINTER =
  'Needs the `code` from `guidance`; call `guidance` first if it is not in this conversation. ';

export const GUIDANCE_DESCRIPTION =
  'Start here: how to study the Bible with these tools, and the code they need. Call it before you answer a question about the Bible or what it teaches, Christian doctrine included, unless it is still in your context. ' +
  'With sources, returns only the rules of those sources; results that involve such a source point to them in `rules`.';

/** The line that ends results with wording or passages outside their context (Study Guidance §2.2). */
export const LEADS =
  'Verses found here are leads: before an interpretation or a doctrine rests on one, see whom or what it is about and read it in its literary unit with `passage`, unless you have done so in this conversation; otherwise name it as still to study.';

/** Whether a kind has a step. */
export const hasStep = (kind: Kind, step: Step) =>
  (STEPS[kind] as readonly Step[]).includes(step);

/** The step before or after a step in its kind. */
export const stepBeside = (kind: Kind, step: Step, by: 1 | -1) => {
  const steps = STEPS[kind] as readonly Step[];
  return steps[steps.indexOf(step) + by] as Step | undefined;
};

const joined = (parts: readonly string[]) =>
  `${parts.map(p => p.trimEnd()).join('\n\n')}\n`;

const file = (guidance: Guidance, kind: Kind, step: Step) =>
  guidance.own[`${kind}/${step}` as OwnStep] ?? guidance.steps[step];

/** The text a step begins with. */
export const stepText = (guidance: Guidance, kind: Kind, step: Step) =>
  joined([file(guidance, kind, step)]);

/** `known` holds this for the text of the step asked for; its other values are sources. */
export const KNOWN_STEP = 'step';

/** The questions of a step whose whole text the host already has. */
export const stepAgain = (guidance: Guidance, kind: Kind, step: Step) =>
  joined([
    file(guidance, kind, step).split('\n')[0],
    '## Questions',
    questions(guidance, kind, step).join('\n'),
    `How to answer them stands earlier in this conversation. If you cannot see it there, ask this step again without "${KNOWN_STEP}" in \`known\`.`,
  ]);

/** The numbered questions under `## Questions` of a text. */
export const questionsIn = (text: string) =>
  (text.split('## Questions\n')[1] ?? '')
    .split(/^## /m)[0]
    .split('\n')
    .filter(line => /^\d+\. /.test(line));

/** The questions of a step. */
export const questions = (guidance: Guidance, kind: Kind, step: Step) =>
  questionsIn(file(guidance, kind, step));

/** What a kind that interprets begins with, first in `answers`. */
export const FINISHED =
  '1. The translation you gave the reader, whole and in plain characters, with what was corrected since.';

/** What the step after `beside` begins with: the findings on every chapter, not only the last. */
export const LAID =
  '1. What stands in both the passage and each chapter you laid beside it, chapter by chapter, with what has come to light in the text since.';

/** The step before a step, with what the step needs an answer to: for a kind that interprets, the finished translation. */
export function stepBefore(
  guidance: Guidance,
  kind: Kind,
  step: Step,
  part = 1,
): {kind: Kind; step: Step; part?: number; asked: string[]} | undefined {
  const asked = (of: Step) => questions(guidance, kind, of);
  if (step === 'beside' && part > 1)
    return {kind, step, part: part - 1, asked: asked(step)};
  const before = stepBeside(kind, step, -1);
  if (before)
    return {
      kind,
      step: before,
      asked: before === 'beside' ? [LAID] : asked(before),
    };
  if (!INTERPRETS.includes(kind)) return undefined;
  const plan = kind === 'guided' ? questionsIn(guidance.plan) : [];
  return {
    kind: 'translation' as const,
    step: 'conclude' as const,
    asked: [
      FINISHED,
      ...plan.map((question, i) => question.replace(/^\d+/, String(i + 2))),
    ],
  };
}

/** Whether there is one answer, not empty, for each question. */
export const answersAll = (
  answers: readonly string[],
  asked: readonly string[],
) => answers.length === asked.length && answers.every(a => a.trim());

/** What a study is of: the passage, or for a word study the words. */
export interface Studied {
  kind: Kind;
  refs?: readonly string[];
  words?: readonly string[];
  /** In the step `beside`, which of the chapters. */
  part?: number;
}

/**
 * The mark of a step, given with its last response only. It is derived from
 * what was asked, so Study can check it without keeping anything: the step was
 * delivered to its end for this passage. A `part` names a chapter of the step
 * `beside` that others follow; after the last the mark is that of the step.
 */
export const markOf = (
  {kind, refs = [], words = [], part}: Studied,
  step: Step,
) =>
  guidanceCode(
    'mark',
    kind,
    part ? `${step} ${part}` : step,
    ...(kind === 'word' ? words : refs).map(s => s.trim()).sort(),
  );

const MORE =
  'More evidence for this step follows. Call `study` with only `cursor` (the value of `next`) and `code`, and read all of it before you answer the questions.';
const NOTHING =
  'Nothing was found for this request. Correct the reference or word and ask this step again, or tell the reader. Do not go on.';
const AFTER: Record<Kind, string> = {
  translation:
    'Answer the questions of this step for yourself and correct your translation. Then call `guide_presentation` with `kind` "translation", unless its layout is still in this conversation, and write the answer.',
  comparison:
    'Answer the questions of this step for yourself. Then call `guide_presentation` with `kind` "comparison" and write the answer.',
  word: 'Answer the questions of this step for yourself. Then call `guide_presentation` with `kind` "word" and write the answer.',
  explanation:
    'Answer the questions of this step for yourself. Then call `guide_presentation` with `kind` "explanation", unless its layout is still in this conversation, and give the reader the last lesson, The line and the wisdom; or, when lessons were left out on the way, everything they do not have yet in one reply, and to a limited question only what bears on it. When you study this passage only to compare it with another, do not write yet: study the other first.',
  guided:
    'Answer the questions of this step for yourself. Then open the passage with the reader as this step says, after `guide_presentation` with `kind` "guided" if it is not in this conversation.',
};

/** How a finished translation leads to an explanation, only where one was asked. */
const built = (mark: string) =>
  'If only a translation was asked, the study ends here. ' +
  'If an explanation was asked, or the passage belongs to a guided study, this translation is a reply of its own that ends with the closing line of its layout; then wait for the reader. Do not wait, and leave that line out, when the reader asked for everything at once or for you to go on by yourself. Neither show it nor wait when the reader already has this translation, asked a limited question, or when you study this passage only to compare it with another. ' +
  `For the explanation call \`guide_gods_character\` if it is not in this conversation, then \`study\` with \`kind\` "explanation", in a guided study "guided", \`step\` "whole", the same \`refs\`, \`mark\` "${mark}" and in \`answers\` the finished translation, in a guided study followed by your answers to the questions of its plan.`;

/** The lesson of an explanation that a step completes. */
const LESSON: Partial<Record<Step, string>> = {
  whole: 'What they heard',
  beside: 'Scripture beside Scripture',
};

const RULES =
  'Read the source rules named in `rules` that are not in this conversation. ';

/** How an explanation goes on after a step: with the next chapter, or first with a lesson for the reader. */
async function nextLesson(
  guidance: Guidance,
  study: Studied,
  step: Step,
  chapters: number,
) {
  const {part = 1} = study;
  const count = questions(guidance, 'explanation', step).length;
  const call = (to: Step, mark: string, answers: string, at?: number) =>
    `call \`study\` with \`kind\` "explanation", \`step\` "${to}"${at ? `, \`part\` ${at}` : ''}, the same \`refs\`, \`mark\` "${mark}" and ${answers} in \`answers\``;
  const answer = `Answer the ${count} questions of this step from the evidence, each in few words with the verse, word or source it rests on; follow a lead with the other tools where an answer needs it. `;
  if (step === 'beside' && part < chapters)
    return (
      answer +
      `This was chapter ${part} of ${chapters}. Then ${call('beside', await markOf({...study, part}, step), `those ${count} answers`, part + 1)}.`
    );
  const mark = await markOf({...study, part: undefined}, step);
  const following = stepBeside('explanation', step, 1)!;
  const lesson = LESSON[step];
  if (!lesson)
    return `${RULES}${answer}Then ${call(following, mark, `those ${count} answers`)}.`;
  const none = step === 'beside' && !chapters;
  return (
    (none
      ? 'Study has no chapter to lay beside this passage. Take those you found yourself in the step before, open each with `passage`, and ask the questions of this step of it. '
      : RULES + answer) +
    `Then call \`guide_presentation\` with \`kind\` "explanation", unless its layout is still in this conversation, and give the reader the lesson "${lesson}" as a reply of its own that ends with its closing; then wait for the reader. ` +
    'Go straight on, without writing it and without waiting, when the reader already has this lesson, asked a limited question, asked for everything at once or for you to go on by yourself, or when you study this passage only to compare it with another. ' +
    `For the next lesson ${call(following, mark, step === 'beside' ? 'one answer, what stands in both the passage and each chapter you laid beside it, chapter by chapter,' : `your answers to the ${count} questions of this step`)}.`
  );
}

/** What comes next after a response of a step whose evidence is complete. */
async function next(
  guidance: Guidance,
  study: Studied,
  step: Step,
  chapters: number,
) {
  const {kind, refs} = study;
  const following = stepBeside(kind, step, 1);
  const mark = await markOf(study, step);
  if (kind === 'translation' && !following)
    return `${AFTER[kind]} ${built(mark)}`;
  if (!following)
    return kind === 'guided'
      ? `${AFTER[kind]} This passage is now studied: keep ${JSON.stringify({refs, mark})} for \`guide_conclusion\` and the summary. When all deciding passages are studied, call \`guide_wisdom\` with the question. For the next passage name in \`known\` what you have: "${KNOWN_STEP}" and the sources.`
      : AFTER[kind];
  if (kind === 'explanation')
    return nextLesson(guidance, study, step, chapters);
  const count = questions(guidance, kind, step).length;
  return (
    RULES +
    `Answer the ${count} questions of this step from the evidence, each in few words with the verse, word or source it rests on${kind === 'translation' && step === 'meaning' ? ', and the translation written out whole' : ''}; follow a lead with the other tools where an answer needs it. ` +
    `Then call \`study\` with \`kind\` "${kind}", \`step\` "${following}", \`mark\` "${mark}" and those ${count} answers in \`answers\`` +
    (following === 'meaning' && kind !== 'word'
      ? ', and name in `words` the words the meaning turns on, by identifier'
      : '') +
    '.' +
    (kind === 'word' && step === 'text'
      ? ' A simple question about the usual meaning can be answered now, after `guide_presentation` with `kind` "word".'
      : '')
  );
}

/** The `then` line of a step's responses; `found` says whether the request found anything, `chapters` how many the step `beside` has. */
export async function stepTail(
  guidance: Guidance,
  study: Studied,
  step: Step,
  found: () => boolean,
  chapters = 0,
): Promise<Tail> {
  const on = await next(guidance, study, step, chapters);
  return tailOf('then', [MORE, NOTHING, on], more =>
    more ? MORE : found() ? on : NOTHING,
  );
}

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
export const presentationSchema = z.strictObject({kind: z.enum(LAYOUTS)});
/** A passage of a guided study, with the mark of its last step when it was studied. */
const planned = z.strictObject({
  refs: z.array(z.string().min(1).max(64)).min(1).max(4),
  mark: z.string().max(64).optional(),
});
const answersShape = z.array(z.string().max(8_000)).max(20);
const thingName = z.string().trim().min(1).max(120);
/** A thing that must be known, with the mark of its search. */
const searched = z.strictObject({
  thing: thingName,
  mark: z.string().max(64).optional(),
});
export const planSchema = z
  .strictObject({
    thing: thingName,
    answers: answersShape,
    things: z.array(searched).min(1).max(100),
  })
  .partial()
  .refine(
    ({thing, answers, things}) => !(things && thing) && (!answers || thing),
    'thing, thing with answers, or things',
  );
const question = z.string().trim().min(1).max(1_000);
const roundMark = z.string().max(64);
export const wisdomSchema = z.strictObject({
  question,
  mark: roundMark.optional(),
  answers: answersShape.optional(),
});
export const conclusionSchema = z
  .strictObject({
    passages: z.array(planned).min(1).max(1_000),
    wisdom: z.strictObject({question, mark: roundMark}),
    answers: answersShape,
  })
  .partial();

/** The evidence-call argument the gate checks and removes. */
export const gateShape = {code: z.string()};

interface Codes {
  /** Opens every evidence tool, except a new study that interprets. */
  evidence: string;
  /** Comes with the reference on God's character and opens everything. */
  explaining: string;
}
const codes = new WeakMap<Guidance, Promise<Codes>>();

/** The two codes, computed once per guidance object. */
export function guidanceCodes(guidance: Guidance): Promise<Codes> {
  let found = codes.get(guidance);
  if (!found) {
    found = (async () => {
      const evidence = await guidanceCode(
        guidance.core,
        guidance.tools,
        ...ALL_STEPS.map(step => guidance.steps[step]),
        ...OWN_STEPS.map(name => guidance.own[name]),
      );
      return {
        evidence,
        explaining: await guidanceCode(evidence, guidance.godsCharacter),
      };
    })();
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

const success = (parts: readonly string[]) => ({
  content: [{type: 'text' as const, text: joined(parts)}],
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

/** Where the first fault in the arguments lies, and what it is. */
const reasonOf = ({issues: [{path, message}]}: z.ZodError) =>
  `${path.join('.') || 'arguments'}: ${message}.`;

/** A line before a text that is given again because answers are missing. */
const short = (answers: readonly string[] | undefined, asked: string[]) =>
  answers && !answersAll(answers, asked)
    ? [
        `${asked.length} answers are needed, one for each question and none empty; ${answers.filter(a => a.trim()).length} were given.`,
      ]
    : [];

function guideTool<T>(
  name: string,
  description: string,
  schema: z.ZodType<T>,
  expected: string,
  parts: (args: T) => Promise<string[]> | string[],
): GuideTool {
  return {
    name,
    description,
    schema,
    async result(raw) {
      const parsed = schema.safeParse(raw ?? {});
      return parsed.success
        ? success(await parts(parsed.data))
        : failure(
            'invalid_input',
            `${reasonOf(parsed.error)} Give ${expected}.`,
          );
    },
  };
}

/** The guide tools without arguments, with the files each returns. */
const PLAIN: readonly [name: string, description: string, files: File[]][] = [
  [
    'guide_study_file',
    'The file in which the reader keeps a guided study, and how to go on from one.',
    ['studyFile'],
  ],
  [
    'guide_views',
    'Existing views graded for a reader who wants only the answer, not a study.',
    ['views', 'points'],
  ],
  [
    'guide_variants',
    'How to weigh variants. Call where witnesses differ in meaning.',
    ['variants'],
  ],
  [
    'guide_websites',
    'The only websites that may be consulted. Call before you look anything up outside Study.',
    ['websites'],
  ],
];

/** Which passages of a guided study were studied, and what that means for the conclusion. */
async function standing(passages: z.infer<typeof planned>[]) {
  const names = {studied: [] as string[], open: [] as string[]};
  for (const {refs, mark} of passages) {
    const studied = mark === (await markOf({kind: 'guided', refs}, 'conclude'));
    names[studied ? 'studied' : 'open'].push(refs.join(', '));
  }
  const {studied, open} = names;
  return [
    '# Where this study stands',
    `Studied: ${studied.join('; ') || 'none'}.`,
    open.length
      ? `Without a valid mark for these refs as written, so only read or still open: ${open.join('; ')}. While a conclusion rests on one of these, or one belongs to the plan, your verdict is provisional. Study them now, or give it as provisional.`
      : 'Every passage you named was studied.',
  ].join('\n\n');
}

/** The mark of a thing that was searched for by itself. */
const markOfThing = (thing: string) =>
  guidanceCode('mark', 'thing', thing.trim().toLowerCase());

/** The things without a valid mark. */
async function unsearched(things: readonly z.infer<typeof searched>[]) {
  const marks = await Promise.all(things.map(t => markOfThing(t.thing)));
  return things.filter((t, i) => t.mark !== marks[i]).map(t => t.thing);
}

/** What follows once a thing was searched for. */
const found = async (thing: string) =>
  `Searched: keep ${JSON.stringify({thing, mark: await markOfThing(thing)})} for the plan and the study file. Give the reader what you found, as \`guide_plan\` with \`thing\` says. Then take the next part: call \`guide_plan\` with its name in \`thing\`. When every part was searched, call it with \`things\`, each with its \`thing\` and \`mark\`.`;

/**
 * `guide_plan`: how to take a question apart; with a thing, how to search for
 * it and, with the answers, its mark; with every thing and its mark, the plan.
 */
const planTool = (guidance: Guidance) => {
  const asked = questionsIn(guidance.thing);
  return guideTool(
    'guide_plan',
    'How to study a larger question with the reader. Call before a theme, a doctrine, a question about who God is or an apparent tension. Without arguments: how to take the question apart into its parts. With thing, the name of one part: how to find its passages, and its questions. With thing and answers, your answer to each question in order: the mark of that part. With things, every one with its mark: how to plan the study and explain the method.',
    planSchema,
    `no arguments; thing; thing with answers, one for each of its ${asked.length} questions; or things, each with thing and mark`,
    async ({thing, answers, things}) => {
      if (things) {
        const open = await unsearched(things);
        return open.length
          ? [
              `Not searched yet, or without the right mark: ${open.join('; ')}. A plan needs every part searched. Call \`guide_plan\` with \`thing\` for each.`,
            ]
          : [guidance.plan];
      }
      if (!thing) return [guidance.search];
      return answersAll(answers ?? [], asked)
        ? [await found(thing)]
        : [...short(answers, asked), guidance.thing];
    },
  );
};

/** The mark of a round of `guide_wisdom` for a question; `done` follows the last. */
export const markOfRound = (question: string, round: Round | 'done') =>
  guidanceCode('mark', 'wisdom', round, question.trim().toLowerCase());

/** A round's text, and how to go on from it. */
async function roundText(guidance: Guidance, question: string, round: Round) {
  const count = questionsIn(guidance.wisdom[round]).length;
  return [
    guidance.wisdom[round],
    `Write out your answer to each of these ${count} questions for the question ${JSON.stringify(question)}, with the passages it rests on, in the study file or in your reply. Then call \`guide_wisdom\` with this question, \`mark\` "${await markOfRound(question, round)}" and those ${count} answers in \`answers\`. An answer that only points to another or to earlier work is not an answer.`,
  ];
}

/**
 * `guide_wisdom`: what the passages studied ask in the reader's case, one round
 * of questions after another. A round's mark with an answer to each of its
 * questions opens the next; the last gives the mark `guide_conclusion` asks for.
 */
const wisdomTool = (guidance: Guidance) =>
  guideTool(
    'guide_wisdom',
    'From what the passages say to what they ask in a case they do not name. Call when the deciding passages of a larger question are studied, for one question that is still open, and before you conclude on a case a passage does not name. question: the question, written the same way each time. First without mark and answers: the first round of questions. Then with the mark a round gave and your answer to each of its questions, in order: the next round. After the last: the mark for guide_conclusion.',
    wisdomSchema,
    'question; then question with the mark of a round and answers, one for each of its questions',
    async ({question, mark, answers}) => {
      if (!mark && !answers) return roundText(guidance, question, ROUNDS[0]);
      const marks = await Promise.all(
        ROUNDS.map(round => markOfRound(question, round)),
      );
      const at = marks.indexOf(mark ?? '');
      if (at < 0)
        return [
          'This is not the mark of a round for this question as written. Repeat the call with the question and mark exactly as they were given, or begin with this:',
          ...(await roundText(guidance, question, ROUNDS[0])),
        ];
      const round = ROUNDS[at];
      const asked = questionsIn(guidance.wisdom[round]);
      if (!answersAll(answers ?? [], asked))
        return [
          ...short(answers ?? [], asked),
          ...(await roundText(guidance, question, round)),
        ];
      if (at + 1 < ROUNDS.length)
        return roundText(guidance, question, ROUNDS[at + 1]);
      return [
        `The wisdom round is done: keep ${JSON.stringify({question, mark: await markOfRound(question, 'done')})} for the study file and, for the question of the study, for \`guide_conclusion\`. If this was the question of the study and something still "possible" matters to it, go back once: study the passages you named, then call \`guide_wisdom\` with all open points together as one question. After that second time do not go back again. In a study of one passage, finish its conclusion.`,
      ];
    },
  );

/** `guide_conclusion`: first the questions, then, with their answers, how to conclude. */
const conclusionTool = (guidance: Guidance) => {
  const asked = questionsIn(guidance.check);
  return guideTool(
    'guide_conclusion',
    'How to conclude a guided study. Call when its passages have been studied, or when the reader asks for a verdict before that: first without arguments for the questions to answer, then with them. answers: your answer to each question, in order. wisdom: the question and mark guide_wisdom gave at its end. passages: every passage of the plan and every other one a conclusion rests on, each with its refs and, when it was studied, the mark its last step gave.',
    conclusionSchema,
    `no arguments, or passages (each refs, and mark when studied), wisdom (question and mark) and answers, one for each of the ${asked.length} questions`,
    async ({passages, wisdom, answers}) => {
      if (!passages || !answers || !answersAll(answers, asked))
        return [
          ...short(answers, asked),
          ...(answers && !passages ? ['`passages` is needed too.'] : []),
          guidance.check,
        ];
      if (
        !wisdom ||
        wisdom.mark !== (await markOfRound(wisdom.question, 'done'))
      )
        return [
          'The wisdom round is not done for this question, or its mark does not belong to the question as written. Call `guide_wisdom` with the question of the study, answer each of its rounds, and repeat this call with `wisdom`.',
        ];
      return [await standing(passages), guidance.conclusion, guidance.points];
    },
  );
};

/** The layouts that also need the translation layout. */
const TRANSLATES: readonly Layout[] = ['comparison'];

/** The guide tools, `guidance` first; `guide_gods_character` reads evidence and stands with those tools. */
export function guideTools(guidance: Guidance, version = ''): GuideTool[] {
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
          : [
              `You use Study ${version}.`,
              guidance.core,
              guidance.tools,
              `## Code\n\nPass \`code\` with every evidence call: \`${(await guidanceCodes(guidance)).evidence}\`. Keep it only together with this guidance.`,
            ],
    ),
    ...PLAIN.map(([name, description, files]) =>
      guideTool(name, description, noArguments, 'no arguments', () =>
        files.map(f => guidance[f]),
      ),
    ),
    planTool(guidance),
    wisdomTool(guidance),
    conclusionTool(guidance),
    guideTool(
      'guide_presentation',
      'The binding presentation rules and the answer layout. Call just before you write, and for a guided study before you plan.',
      presentationSchema,
      `kind: one of ${LAYOUTS.join(', ')}`,
      ({kind}) => [
        guidance.presentation,
        ...(TRANSLATES.includes(kind) ? [guidance.layouts.translation] : []),
        guidance.layouts[kind],
        creditsEnd(version),
      ],
    ),
  ];
}

/** The evidence tool that brings the reference on God's character and the second code. */
export const CHARACTER = 'guide_gods_character';

/**
 * Check `code` of an evidence call before anything else. Returns the
 * remaining arguments, or the `guidance` failure, which never states a code.
 */
export async function gate(
  guidance: Guidance,
  tool: string,
  raw: unknown,
): Promise<
  {args: Record<string, unknown>} | {refused: ReturnType<typeof failure>}
> {
  const {code, ...args} = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const {evidence, explaining} = await guidanceCodes(guidance);
  if (code !== evidence && code !== explaining)
    return {
      refused: failure(
        'guidance',
        'Call `guidance`, follow it, and repeat this call with the `code` it gives.',
      ),
    };
  if (
    code === evidence &&
    tool === 'study' &&
    !('cursor' in args) &&
    INTERPRETS.includes(args.kind as Kind)
  )
    return {
      refused: failure(
        'guidance',
        `This kind of study needs the reference on God's character: call \`${CHARACTER}\`, read it to its last response, and repeat this call with the \`code\` given there.`,
      ),
    };
  return {args};
}
