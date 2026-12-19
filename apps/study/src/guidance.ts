/**
 * Study guidance delivery (Study Guidance §2.2): the core guidance as the
 * `instructions` of `initialize`, the `guidance` tool for the core and the
 * method topics, and the pointer that begins every evidence tool description.
 * The texts are the files of `apps/study/guidance/`, bundled by
 * `guidance-files.ts` and supplied by the Worker's entry point.
 */
import {z} from 'zod';

/** The method topics, one file each under `guidance/methods/`. */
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

export const POINTER =
  'If the Study guidance is not already in this conversation, call `guidance` first. ';

export const GUIDANCE_DESCRIPTION =
  'Study guidance: how to study Scripture with these tools. Without topic: the core guidance. With topic: the detailed method for one kind of study.';

export const guidanceSchema = z.strictObject({
  topic: z.enum(TOPICS).optional(),
});

/** The text the `guidance` tool returns for its arguments, or an `invalid_input` failure. */
export function guidanceResult(guidance: Guidance, raw: unknown) {
  const parsed = guidanceSchema.safeParse(raw ?? {});
  if (!parsed.success)
    return {
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({
            error: {
              code: 'invalid_input',
              message: `topic: one of ${TOPICS.join(', ')}, or none for the core guidance`,
            },
          }),
        },
      ],
      isError: true,
    };
  const text = guidance[parsed.data.topic ?? 'study'];
  return {content: [{type: 'text' as const, text}]};
}
