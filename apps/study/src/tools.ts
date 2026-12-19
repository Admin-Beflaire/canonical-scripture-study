/**
 * The Study tools (Study MCP §2.2–§2.3): `guidance` and the five evidence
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
  GUIDANCE_DESCRIPTION,
  INSTRUCTIONS,
  POINTER,
  gate,
  gateShape,
  guidanceResult,
  namesCharacter,
  guidanceSchema,
  type Guidance,
} from './guidance.ts';
import {
  decodeCursor,
  respond,
  utf8,
  type Key,
  type SliceAt,
} from './envelope.ts';
import type {Op} from './ops/common.ts';
import {entries} from './ops/entries.ts';
import {links} from './ops/links.ts';
import {occurrences} from './ops/occurrences.ts';
import {passage} from './ops/passage.ts';
import {sources} from './ops/sources.ts';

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
  const ref = bytes(b.MAX_REF_BYTES, 'a reference');
  const key = bytes(b.MAX_KEY_BYTES, 'a key');
  return {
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
      })
      .refine(args => !args.ns || args.keys, {
        message: 'ns needs keys: true',
        path: ['ns'],
      }),
    entries: z.strictObject({
      keys: z.array(key).min(1).max(b.MAX_KEYS),
      sources: ids.optional(),
    }),
    links: z.strictObject({
      ref,
      kinds: z.array(z.enum(['relation', 'support', 'aid'])).optional(),
      sources: ids.optional(),
    }),
    occurrences: z.strictObject({
      key,
      witness: bytes(64, 'a witness siglum').optional(),
      counts: z.boolean().optional(),
      sources: ids.optional(),
    }),
  };
}

export type Name = keyof ReturnType<typeof schemas>;

const OPS: Record<Name, Op<never>> = {
  sources,
  passage,
  entries,
  links,
  occurrences,
};

/** Order-key length per tool; a cursor key three longer resumes inside an item delivered in parts. */
const keyLength = (name: Name, args: Record<string, unknown>) =>
  ({
    sources: 1,
    passage: 4,
    entries: 3,
    links: 4,
    occurrences: args.counts ? 1 : 5,
  })[name];

const CURSOR =
  ' A result with next continues by calling the tool again with only {cursor: next, work, code}.';
export const DESCRIPTIONS: Record<Name, string> = {
  sources:
    'Lists the available sources with kind, reference scheme, literary division, identity, citation and date; with ids also their rights and notices. kinds filters by text, aid, support or relation.',
  passage:
    'Returns the stored text of passages from the text sources, with their literary context, headings, citations, gaps and correspondences. refs are reader references in NRSVA numbering (John.3.16, Rom.3.21-26, Gen.1.1-2.3, Ps.23, Ps.51.0) or native references <scheme>:<label> (heb-mt:Ps.51.3); context block (default) or none; detail standard (default), text or full; keys: true adds the language-aid keys of the requested verses in batches for entries.' +
    CURSOR,
  entries:
    'Returns language-aid, supporting and character-study articles by key: identifiers <ns>:<value> (strong:H7225G, morph-heb:HR/Ncfsa), lemma:<word>, subj:<subject>, character:reference, character:study or character:study/<section>.' +
    CURSOR,
  links:
    'Returns the relations, supporting articles and aids indexed at one reader or native reference, with the indexed range each matched. kinds filters by relation, support or aid.' +
    CURSOR,
  occurrences:
    'Returns the occurrences of a key in the text sources as native positions with counts: form:<word>, lemma:<word> or an identifier <ns>:<value>; witness keeps one witness siglum; counts: true returns counts only.' +
    CURSOR,
};

const reply = (text: string) => ({content: [{type: 'text' as const, text}]});

function validate(call: Call, name: Name, raw: unknown) {
  const parsed = schemas(call.bounds)[name].safeParse(raw ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw invalid(`${issue.path.join('.') || 'arguments'}: ${issue.message}`);
  }
  if (utf8(JSON.stringify(parsed.data)) > call.bounds.MAX_ARGS_BYTES)
    throw invalid(`arguments: at most ${call.bounds.MAX_ARGS_BYTES} bytes`);
  return parsed.data as Record<string, unknown>;
}

async function run(call: Call, name: Name, raw: unknown) {
  const input = (raw ?? {}) as Record<string, unknown>;
  let args: Record<string, unknown>;
  let w: unknown;
  let k: Key | undefined;
  if ('cursor' in input) {
    if (Object.keys(input).length !== 1 || typeof input.cursor !== 'string')
      throw invalid('a call with cursor carries no other argument');
    const cursor = decodeCursor(input.cursor, name, call.bounds.MAX_CURSOR);
    args = validate(call, name, cursor.a);
    w = cursor.w;
    k = cursor.k;
  } else args = validate(call, name, input);
  let slice: SliceAt | undefined;
  if (k && k.length === keyLength(name, args) + 3) {
    const [part, from, index] = k.slice(-3);
    if (
      ![part, from, index].every(n => typeof n === 'number') ||
      (part as number) < 0 ||
      (from as number) < 0 ||
      (index as number) < 1
    )
      throw invalid('cursor: malformed');
    slice = {part, from, index} as SliceAt;
    k = k.slice(0, -3);
  }
  const window = await OPS[name](call, args as never, w, k);
  return respond(call, name, args, w, k, slice, window);
}

/** Validate, run, and return the result or a `{code, message}` failure with one safe log line. */
export function tool(deps: Deps, name: Name) {
  return async (raw: unknown) => {
    const started = Date.now();
    const call = newCall(deps);
    const counts = () => ({
      ms: Date.now() - started,
      d1: call.stats.d1,
      rows_read: call.stats.rows,
      r2: call.stats.r2,
      r2_bytes: call.stats.bytes,
    });
    try {
      const result = await run(call, name, raw);
      deps.log?.({
        component: 'study',
        tool: name,
        outcome: 'ok',
        ...counts(),
        bytes: utf8(result.body),
        next: result.next,
      });
      return reply(result.body);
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
  for (const name of Object.keys(OPS) as Name[]) {
    const own = (shapes[name] as z.ZodObject).shape;
    const schema = z
      .strictObject({...gateShape, ...own})
      .or(z.strictObject({...gateShape, cursor: z.string()}));
    // Every `entries` call, its continuations included, runs at one bound that
    // leaves room for the character rules item, so slice counts stay stable.
    const cap = newCall(deps).bounds.MAX_RESULT_BYTES;
    const run = tool(
      name === 'entries'
        ? {
            ...deps,
            bounds: {
              ...deps.bounds,
              MAX_RESULT_BYTES: cap - utf8(guidance.characterUse),
            },
          }
        : deps,
      name,
    );
    server.registerTool(
      name,
      {
        description: `${POINTER}${DESCRIPTIONS[name]}`,
        inputSchema: advertised(schema),
        annotations: READ_ONLY,
      },
      async (raw: unknown) => {
        const checked = await gate(guidance, raw);
        if ('args' in checked) {
          const result = await run(checked.args);
          if (!namesCharacter(name, checked.args)) return result;
          if ('isError' in result && result.isError) return result;
          return {
            ...result,
            content: [
              {type: 'text' as const, text: guidance.characterUse},
              ...result.content,
            ],
          };
        }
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
 * Register `guidance` (Study Guidance §2.2). Each call logs one line, so the
 * order of guidance and evidence calls in a conversation is visible.
 */
function registerGuidance(server: McpServer, deps: Deps, guidance: Guidance) {
  server.registerTool(
    'guidance',
    {
      description: GUIDANCE_DESCRIPTION,
      inputSchema: advertised(guidanceSchema),
      annotations: READ_ONLY,
    },
    async (raw: unknown) => {
      const result = await guidanceResult(guidance, raw);
      deps.log?.({
        component: 'study',
        tool: 'guidance',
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
  registerGuidance(server, deps, guidance);
  registerEvidenceTools(server, deps, guidance);
  return server;
}
