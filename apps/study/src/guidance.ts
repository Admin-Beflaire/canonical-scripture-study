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

/** The guidance texts: `study` is `study.md`, each topic `methods/<topic>.md`. */
export type Guidance = Readonly<Record<'study' | Topic, string>>;

export const INSTRUCTIONS =
  'Canonical Scripture Study: evidence from Scripture in its original languages, with study aids. ' +
  'Before any evidence call, call `guidance` with the kinds of work the question involves and follow the guidance it returns. ' +
  'Every evidence call carries `work` and the `code` that result gives for it. ' +
  'If that guidance is no longer in this conversation, call `guidance` again.';

export const POINTER =
  'Needs `work` and its `code` from `guidance`; call `guidance` first if its result is not in this conversation. ';

export const GUIDANCE_DESCRIPTION =
  'Study guidance: how to study Scripture with these tools. Returns the core guidance, the method for each requested kind of work, and the code that evidence calls for that kind need.';

export const guidanceSchema = z.strictObject({
  work: z
    .array(z.enum(TOPICS))
    .min(1)
    .max(TOPICS.length)
    .refine(work => new Set(work).size === work.length, 'distinct kinds'),
});

/** The evidence-call arguments the gate checks and removes. */
export const gateShape = {
  work: z.enum(TOPICS),
  code: z.string(),
};

const codes = new WeakMap<Guidance, Promise<Record<Topic, string>>>();

/** The code of each kind of work, computed once per guidance object. */
export function guidanceCodes(guidance: Guidance) {
  let found = codes.get(guidance);
  if (!found) {
    found = Promise.all(
      TOPICS.map(t => guidanceCode(t, guidance.study, guidance[t])),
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
      `work: a list of distinct kinds of work from ${TOPICS.join(', ')}`,
    );
  const all = await guidanceCodes(guidance);
  const work = TOPICS.filter(t => parsed.data.work.includes(t));
  const text = [
    guidance.study.trimEnd(),
    ...work.map(t => guidance[t].trimEnd()),
    '## Guidance codes\n\n' +
      'Pass `work` and its `code` with every evidence call. Keep a code only together with this guidance; if this guidance is no longer in your context, call `guidance` again.\n\n' +
      work.map(t => `- ${t}: \`${all[t]}\``).join('\n'),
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
    ? `\`work\` ["${kind}"], or the kinds of work of this question,`
    : `\`work\` naming the kinds of work of this question (${TOPICS.join(', ')}),`;
  return {
    refused: failure(
      'guidance',
      `Call \`guidance\` with ${request} and repeat this call with \`work\` and the \`code\` given at the end of its result.`,
    ),
  };
}
