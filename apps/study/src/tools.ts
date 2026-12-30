/**
 * The Study tools (Study MCP §2.2–§2.3): `guidance` and the evidence
 * tools with their names, descriptions, strict input schemas, read-only
 * annotations, cursors and one log line per call.
 */
import {
  McpServer,
  type StandardSchemaWithJSON,
} from '@modelcontextprotocol/server';
import {z} from 'zod';
import {NAMESPACES} from '@css/contracts/src/data/index.ts';
import type {Bounds} from './config.ts';
import {StudyError, invalid, newCall, type Call, type Deps} from './context.ts';
import {errorCategory} from './db.ts';
import {
  ALL_STEPS,
  CHARACTER,
  INSTRUCTIONS,
  KINDS,
  KNOWN_STEP,
  LEADS,
  POINTER,
  answersAll,
  gate,
  gateShape,
  guidanceCodes,
  guideTools,
  hasStep,
  markOf,
  stepAgain,
  stepBefore,
  stepTail,
  stepText,
  type Guidance,
  type Kind,
  type Step,
} from './guidance.ts';
import {
  decodeCursor,
  respond,
  tailOf,
  utf8,
  type Key,
  type SliceAt,
  type Window,
} from './envelope.ts';
import type {Op} from './ops/common.ts';
import {entries} from './ops/entries.ts';
import {links} from './ops/links.ts';
import {occurrences} from './ops/occurrences.ts';
import {passage} from './ops/passage.ts';
import {sources} from './ops/sources.ts';
import {BESIDE, study, type StudyArgs} from './ops/study.ts';

const ID = /^[a-z][a-z0-9-]{1,39}$/;
const CONTROL = /\p{Cc}/u;

function schemas(b: Bounds) {
  const bytes = (max: number, what: string) =>
    z
      .string()
      .min(1)
      .refine(value => utf8(value) <= max && !CONTROL.test(value), {
        message: `${what} of at most ${max} bytes without control characters`,
      });
  const ids = z
    .array(z.string().regex(ID, 'a source identifier'))
    .max(b.MAX_SOURCES);
  // Every source, and the step's text.
  const known = z
    .array(z.string().regex(ID, 'a source identifier or "step"'))
    .max(b.MAX_SOURCES + 1);
  const ref = bytes(b.MAX_REF_BYTES, 'a reference');
  const key = bytes(b.MAX_KEY_BYTES, 'a key');
  return {
    study: z.strictObject({
      kind: z.enum(KINDS as [Kind, ...Kind[]]),
      step: z.enum(ALL_STEPS as [Step, ...Step[]]),
      refs: z.array(ref).min(1).max(b.MAX_STEP_REFS).optional(),
      words: z.array(key).min(1).max(b.MAX_STEP_WORDS).optional(),
      books: z.array(z.string().max(8)).min(1).max(b.MAX_REFS).optional(),
      answers: z.array(z.string()).optional(),
      mark: z.string().max(64).optional(),
      part: z.number().int().min(1).max(BESIDE).optional(),
      known: known.optional(),
    }),
    [CHARACTER]: z.strictObject({}),
    sources: z.strictObject({
      ids: ids.optional(),
      kinds: z.array(z.enum(['text', 'aid', 'support', 'relation'])).optional(),
    }),
    passage: z
      .strictObject({
        refs: z.array(ref).min(1).max(b.MAX_REFS),
        sources: ids.optional(),
        context: z.enum(['block', 'none']).optional(),
        detail: z.enum(['standard', 'text', 'full']).optional(),
        keys: z.boolean().optional(),
        ns: z.array(z.enum(NAMESPACES)).optional(),
        known: known.optional(),
      })
      .refine(args => !args.ns || args.keys, {
        message: 'ns needs keys: true',
        path: ['ns'],
      }),
    entries: z.strictObject({
      keys: z.array(key).min(1).max(b.MAX_KEYS),
      sources: ids.optional(),
      known: known.optional(),
    }),
    links: z.strictObject({
      ref,
      kinds: z.array(z.enum(['relation', 'support', 'aid'])).optional(),
      sources: ids.optional(),
      known: known.optional(),
    }),
    occurrences: z.strictObject({
      key,
      sources: ids.optional(),
      known: known.optional(),
    }),
  };
}

export type Name = keyof ReturnType<typeof schemas>;

type Plain = Exclude<Name, 'study' | typeof CHARACTER>;
const OPS: Record<Plain, Op<never>> = {
  sources,
  passage,
  entries,
  links,
  occurrences,
};

const KNOWN =
  ' known: the sources whose src entry is still in your conversation: they come without credit and citation.';
const CURSOR =
  ' A result with next continues by calling the tool again with only {cursor: next, code}.';
export const DESCRIPTIONS: Record<Name, string> = {
  study:
    'The way to study any passage or word, step by step: each step returns its questions, how to answer them, the evidence for them and what comes next. The other evidence tools are for leads. kind: translation, explanation (what a passage means), word, comparison (witnesses of one passage) or guided (a passage of a guided study). An explanation is built on a translation: first every step of kind translation, then explanation. step: for a translation or comparison text, setting, meaning, conclude; for explanation whole, scripture, beside, line, conclude; for guided whole, scripture, conclude; for a word text, meaning, conclude; each result names the next. refs: the passage, at most 60 verses, in guided at most twelve, those the question turns on, the same in every step. words: the word studied, or in meaning the words the meaning turns on (strong:G4687 or lemma:<word>). books: in meaning, the books whose verses come in wording. answers: from the second step, your answer to each question of the step before, in order; in the step whole, first the finished translation and in guided then your answers to the last questions of guide_plan. mark: from the second step, the mark that the last response of the step before gave (for whole: the last step of the translation) for these refs or, in a word study, these words. part: in the step beside, which chapter is laid beside the passage, 1 first and then as `then` says.' +
    KNOWN +
    ' With "step" in known, a step whose text you still have gives only its questions.' +
    CURSOR,
  [CHARACTER]:
    "Rules for interpreting in the light of God's character, the reference on His character and, with its last response, the code that explaining a passage needs. Call before you interpret." +
    CURSOR,
  sources:
    'Lists the available sources with what each is for (use), its line for the Sources of an answer (credit), whether it has its own rules (rules), kind, reference scheme, literary division, identity, citation and date; with ids also their rights and notices. kinds filters by text, aid, support or relation.',
  passage:
    'Returns the stored text of passages from the text sources, with their literary context, headings, citations, gaps and correspondences. refs are reader references in NRSVA numbering (John.3.16, Rom.3.21-26, Gen.1.1-2.3, Ps.23, Ps.51.0) or native references <scheme>:<label> (heb-mt:Ps.51.3); context block (default) or none, which gives of the literary units only name, ranges and links; detail standard (default), text or full; keys: true adds the language-aid keys of the requested verses in batches for entries.' +
    KNOWN +
    CURSOR,
  entries:
    'Returns language-aid, and supporting articles by key: identifiers <ns>:<value> (strong:H7225G, morph-heb:HR/Ncfsa), lemma:<word>, subj:<subject>. The parts of a joined morphology code are looked up one by one; a source without an extended Strong number answers with the plain number.' +
    KNOWN +
    CURSOR,
  links:
    'Returns the relations, supporting articles and aids indexed at one reader or native reference, with the indexed range each matched. kinds filters by relation, support or aid.' +
    KNOWN +
    CURSOR,
  occurrences:
    'Returns ordered native positions for form:<word>, lemma:<word> or an identifier <ns>:<value>. Use passage to read the wording and its witness membership.' +
    KNOWN +
    CURSOR,
};

const reply = (text: string) => ({content: [{type: 'text' as const, text}]});

function validate(call: Call, name: Name, raw: unknown) {
  const parsed = schemas(call.bounds)[name].safeParse(raw ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw invalid(`${issue.path.join('.') || 'arguments'}: ${issue.message}`);
  }
  const {answers, mark, ...args} = parsed.data as Record<string, unknown>;
  if (utf8(JSON.stringify(args)) > call.bounds.MAX_ARGS_BYTES)
    throw invalid(`arguments: at most ${call.bounds.MAX_ARGS_BYTES} bytes`);
  return {args, before: {answers, mark} as Before};
}

/** What a step takes from the step before it; it goes no further. */
interface Before {
  answers?: string[];
  mark?: string;
}

/**
 * A step asks for an answer to each question of the step before it, and for
 * the mark that step gave at its end. The first step of a kind that interprets
 * asks for the finished translation and the mark of its last step.
 */
async function checkBefore(
  call: Call,
  guidance: Guidance,
  args: StudyArgs,
  {answers = [], mark}: Before,
) {
  const {kind, step, part} = args;
  if (!hasStep(kind, step)) return;
  const before = stepBefore(guidance, kind, step, part);
  if (!before) {
    if (answers.length) throw invalid('answers: the first step takes none');
    return;
  }
  const {asked} = before;
  if (utf8(JSON.stringify(answers)) > call.bounds.MAX_ANSWERS_BYTES)
    throw invalid(
      `answers: at most ${call.bounds.MAX_ANSWERS_BYTES} bytes; a few words each, and a translation without notes`,
    );
  const all = answersAll(answers, asked);
  const marked =
    mark ===
    (await markOf(
      {...args, kind: before.kind, part: before.part},
      before.step,
    ));
  if (all && marked) return;
  const later =
    step === 'beside' && !part
      ? ' For a later chapter also name its `part`, as `then` said.'
      : '';
  if (before.kind !== kind) throw invalid(first(kind, asked, all));
  if (all)
    throw invalid(
      `mark: the step ${step} needs the mark in \`then\` of the last response of the step ${before.step}${before.part ? `, part ${before.part},` : ''} for the same ${kind === 'word' ? 'words' : 'refs'}, written the same way. If you have that mark, repeat the call with them as they were; otherwise ask for the step ${before.step} and read it to its last response; then answer its questions from it.${later}`,
    );
  throw invalid(
    `answers: the step ${step} needs one answer for each of the ${asked.length} questions of the step ${before.step}. If the evidence of that step is not in this conversation, ask for it again; otherwise answer its questions.${later}\n${asked.join('\n')}`,
  );
}

/** Why a kind that interprets cannot begin: it stands on a finished translation of the same passage. */
const first = (kind: Kind, asked: readonly string[], all: boolean) =>
  all
    ? `mark: \`${kind}\` begins from a finished translation: it needs the mark in \`then\` of the last step of \`kind\` "translation" for the same refs, written the same way. If you have that mark, repeat the call with them as they were; otherwise study the translation first, from the step text on. If the reader already has the translation and only the mark is lost, go through its steps again to check it, do not show it to the reader again, and go straight on to the step whole.`
    : `answers: \`${kind}\` begins from a finished translation. If this passage is not translated in this conversation, study it first with \`kind\` "translation", from the step text on. Then give one answer for each of these${kind === 'guided' ? '; when the plan is not in this conversation, `guide_plan` with `things` gives it again' : ''}:\n${asked.join('\n')}`;

/** The window of a call, with the fields its responses end with. */
async function open(
  call: Call,
  name: Name,
  args: Record<string, unknown>,
  w: unknown,
  k: Key | undefined,
  guidance: Guidance,
): Promise<Window> {
  if (name === 'study') {
    const step = args as unknown as StudyArgs;
    const {window, found, chapters} = await study(call, step, k);
    return {
      ...window,
      tail: await stepTail(guidance, step, step.step, found, chapters),
    };
  }
  if (name === CHARACTER) {
    const {explaining} = await guidanceCodes(guidance);
    const window = await entries(call, {keys: ['character:reference']}, w, k);
    return {
      ...window,
      tail: tailOf('code', [explaining], more =>
        more ? undefined : explaining,
      ),
    };
  }
  const window = await OPS[name](call, args as never, w, k);
  return window.leads
    ? {...window, tail: tailOf('then', [LEADS], () => LEADS)}
    : window;
}

/** What the host says it already has. */
const knownIn = ({known}: Record<string, unknown>): ReadonlySet<string> =>
  new Set((known as string[] | undefined) ?? []);

/** The guidance a tool's first response begins with. */
function preface(
  name: Name,
  args: Record<string, unknown>,
  guidance: Guidance,
): string | undefined {
  if (name === CHARACTER) return guidance.godsCharacter;
  if (name !== 'study') return undefined;
  const {kind, step} = args as unknown as StudyArgs;
  if (!hasStep(kind, step)) return undefined;
  return knownIn(args).has(KNOWN_STEP)
    ? stepAgain(guidance, kind, step)
    : stepText(guidance, kind, step);
}

async function run(call: Call, name: Name, raw: unknown, guidance: Guidance) {
  const input = (raw ?? {}) as Record<string, unknown>;
  let args: Record<string, unknown>;
  let w: unknown;
  let k: Key | undefined;
  let slice: SliceAt | undefined;
  const resumed = 'cursor' in input;
  if (resumed) {
    if (Object.keys(input).length !== 1 || typeof input.cursor !== 'string')
      throw invalid('a call with cursor carries no other argument');
    const cursor = decodeCursor(input.cursor, name, call.bounds.MAX_CURSOR);
    ({args} = validate(call, name, cursor.a));
    w = cursor.w;
    k = cursor.k;
    if (cursor.s) {
      const [part, from, index] = cursor.s;
      slice = {part, from, index};
    }
  } else {
    const valid = validate(call, name, input);
    args = valid.args;
    if (name === 'study')
      await checkBefore(
        call,
        guidance,
        args as unknown as StudyArgs,
        valid.before,
      );
  }
  call.known = knownIn(args);
  const text = preface(name, args, guidance);
  // Every call of a request runs at one bound that leaves room for the text of
  // its first response, so slice counts stay stable.
  if (text) call.bounds.MAX_RESULT_BYTES -= utf8(text);
  const window = await open(call, name, args, w, k, guidance);
  const result = await respond(call, name, args, w, k, slice, window);
  return {...result, args, text: resumed ? undefined : text};
}

/** The kind and step of a call for its log line, and no other text a host sends. */
const stepOf = ({kind, step}: Partial<Pick<StudyArgs, 'kind' | 'step'>>) => ({
  ...(KINDS.includes(kind!) ? {kind} : {}),
  ...(ALL_STEPS.includes(step!) ? {step} : {}),
});

/** Validate, run, and return the result or a `{code, message}` failure with one safe log line. */
export function tool(deps: Deps, name: Name, guidance: Guidance) {
  return async (raw: unknown) => {
    const started = Date.now();
    const call = newCall(deps);
    const about =
      name === 'study' ? stepOf((raw as Partial<StudyArgs> | null) ?? {}) : {};
    const counts = () => ({
      ms: Date.now() - started,
      d1: call.stats.d1,
      rows_read: call.stats.rows,
      r2: call.stats.r2,
      r2_bytes: call.stats.bytes,
    });
    try {
      const result = await run(call, name, raw, guidance);
      deps.log?.({
        component: 'study',
        tool: name,
        ...(name === 'study' ? stepOf(result.args) : {}),
        outcome: 'ok',
        ...counts(),
        bytes: utf8(result.body),
        next: result.next,
      });
      const {content} = reply(result.body);
      return {
        content: result.text
          ? [...reply(result.text).content, ...content]
          : content,
      };
    } catch (error) {
      const failure =
        error instanceof StudyError
          ? error
          : new StudyError('internal', 'an unexpected error occurred', {
              stage: 'tool',
              reason: errorCategory(error),
            });
      deps.log?.({
        component: 'study',
        tool: name,
        ...about,
        outcome: 'error',
        code: failure.code,
        ...(failure.stage ? {stage: failure.stage} : {}),
        reason: failure.reason,
        ...(failure.status ? {status: failure.status} : {}),
        ...counts(),
      });
      return {
        ...reply(
          JSON.stringify({
            error: {code: failure.code, message: failure.message},
          }),
        ),
        isError: true,
      };
    }
  };
}

/**
 * The schema as advertised to the host. The SDK's own check is a pass-through
 * so that invalid arguments reach the tool and fail as `invalid_input`.
 */
function advertised(schema: z.ZodType): StandardSchemaWithJSON {
  const standard = schema['~standard'];
  return {'~standard': {...standard, validate: value => ({value})}};
}

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/**
 * Register the evidence tools; each description begins with the guidance
 * pointer, and every call passes the guidance gate before the tool runs.
 */
function registerEvidenceTools(
  server: McpServer,
  deps: Deps,
  guidance: Guidance,
) {
  const shapes = schemas({...newCall(deps).bounds});
  for (const name of Object.keys(shapes) as Name[]) {
    const own = (shapes[name] as z.ZodObject).shape;
    const schema = z
      .strictObject({...gateShape, ...own})
      .or(z.strictObject({...gateShape, cursor: z.string()}));
    const run = tool(deps, name, guidance);
    server.registerTool(
      name,
      {
        description: `${POINTER}${DESCRIPTIONS[name]}`,
        inputSchema: advertised(schema),
        annotations: READ_ONLY,
      },
      async (raw: unknown) => {
        const checked = await gate(guidance, name, raw);
        if ('args' in checked) return run(checked.args);
        deps.log?.({
          component: 'study',
          tool: name,
          outcome: 'error',
          code: 'guidance',
          reason: 'guidance code missing or wrong',
        });
        return checked.refused;
      },
    );
  }
}

/**
 * Register the guide tools (Study Guidance §2.2), `guidance` first. Each call
 * logs one line, so the order of guidance and evidence calls in a conversation
 * is visible.
 */
function registerGuides(
  server: McpServer,
  deps: Deps,
  guidance: Guidance,
  version: string,
) {
  for (const guide of guideTools(guidance, version))
    server.registerTool(
      guide.name,
      {
        description: guide.description,
        inputSchema: advertised(guide.schema),
        annotations: READ_ONLY,
      },
      async (raw: unknown) => {
        const result = await guide.result(raw);
        deps.log?.({
          component: 'study',
          tool: guide.name,
          outcome: result.isError ? 'error' : 'ok',
          ...(result.isError ? {code: 'invalid_input'} : {}),
          bytes: utf8(result.content[0].text),
        });
        return result;
      },
    );
}

/**
 * The Study MCP server for one request: the pointer as `instructions`,
 * `guidance`, and the gated evidence tools whose descriptions begin with the pointer.
 */
export function studyServer(
  deps: Deps,
  version: string,
  guidance: Guidance,
): McpServer {
  const server = new McpServer(
    {name: 'css-study', version},
    {capabilities: {tools: {}}, instructions: INSTRUCTIONS},
  );
  registerGuides(server, deps, guidance, version);
  registerEvidenceTools(server, deps, guidance);
  return server;
}
