/**
 * The operation registry: the single definition of what Control can start
 * (Control MCP and Task Execution §2.3). No behaviour and no Worker or Node
 * dependency, so the Worker and `preparation/` both import it.
 */
import {z} from 'zod';

/** Source identifiers (Source Records §2.1). */
export const SOURCE_ID = /^[a-z][a-z0-9-]{1,39}$/;
/** Division ids name the committed units file, `collection/divisions/<id>.ndjson`. */
const DIVISION_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MAX_TASK_BYTES = 256 * 1024;
export const MAX_RESULT_BYTES = 512 * 1024;
export const MAX_NOTE_CHARS = 2000;

const sourceId = z.string().regex(SOURCE_ID);
const https = z.url({protocol: /^https$/});
const text = z.string().min(1).max(2000);
const name = z.string().min(1).max(200);
const line = z.record(z.string(), z.unknown());
const lines = z.array(line).min(1);
const decision = https.describe(
  "https link to the owner's recorded decision; checked for presence and form only",
);
const force = z
  .boolean()
  .optional()
  .describe('Repeat for a concrete reason, such as a changed specification');

/** A step's target: a source, or none for division and scheme changes. */
type Target = 'source' | 'none';

interface Entry {
  purpose: string;
  target: Target;
  args: z.ZodType;
}

const entry = (
  purpose: string,
  target: Target,
  args: z.ZodType = z.strictObject({}),
): Entry => ({purpose, target, args});

const requires = (field: string, when: string) => ({
  message: `${field} is required with ${when}`,
  path: [field],
});

export const OPERATIONS = {
  register: entry(
    'Create or update the source manifest from its source module and the recorded owner decisions.',
    'source',
    z
      .strictObject({
        admission: decision
          .optional()
          .describe(
            "Owner's admission decision: required to create the manifest, to admit a removed source again or to change the licence basis",
          ),
        version: name
          .optional()
          .describe('With admission and pins: the approved version'),
        pins: z
          .array(
            z.strictObject({
              name,
              sha256: z.string().regex(/^[0-9a-f]{64}$/),
            }),
          )
          .optional()
          .describe(
            'With admission: the expected SHA-256 of every declared input of an approved-version source',
          ),
        valuable: z
          .boolean()
          .optional()
          .describe(
            'Valuable classification; requires reason. Inputs and accepted evidence are then kept in the backup',
          ),
        reason: text.optional().describe('Required with valuable'),
        replaces: sourceId
          .optional()
          .describe(
            'Only when creating a new edition: the replaced source, whose active corrections are carried',
          ),
      })
      .refine(
        a => a.valuable === undefined || a.reason !== undefined,
        requires('reason', 'valuable'),
      ),
  ),
  acquire: entry(
    'Obtain the fetched and supplied inputs of an admitted source.',
    'source',
    z.strictObject({
      fresh: z
        .boolean()
        .optional()
        .describe("Obtain again inputs retrieved before the task's cutoff"),
      files: z
        .array(z.strictObject({name, url: https}))
        .optional()
        .describe('Replaces the declared inputs; URLs on an admitted origin'),
      version: name.optional().describe('Upstream version obtained'),
    }),
  ),
  record: entry(
    'Add or replace preserved records (corrections, enrichments or word spans).',
    'source',
    z.strictObject({
      file: z.enum(['corrections', 'enrichments', 'word-spans']),
      lines: lines.describe(
        'Record lines; a correction line with the id of an active correction may change only at and reads. A correction with proposes is searched under it (fields lem, l, id); at "*" with where {field: value} targets every word holding reads',
      ),
    }),
  ),
  supersede: entry(
    'Supersede an accepted correction on the owner decision.',
    'source',
    z.strictObject({
      correction: name.describe('Id of the correction to supersede'),
      by: name.nullable().describe('Id of the replacing correction, or null'),
      decision,
    }),
  ),
  prepare: entry(
    'Prepare evidence from the inputs and preserved records.',
    'source',
  ),
  restore: entry(
    "Copy a valuable source's prepared copies to its evidence keys.",
    'source',
  ),
  check: entry(
    'Check the source and record its acceptance.',
    'source',
    z.strictObject({force}),
  ),
  index: entry(
    'Index and publish an accepted source.',
    'source',
    z.strictObject({force}),
  ),
  division: entry(
    'Create or change a literary division, or without units or file reload its stored units.',
    'none',
    z
      .strictObject({
        division: name.describe('Division id'),
        units: z
          .array(line)
          .optional()
          .describe(
            'units.ndjson lines replacing the blocks of books (an empty list removes them); requires scheme, basis and books. Omit units and file to reload the stored units',
          ),
        file: z
          .literal(true)
          .optional()
          .describe(
            'Instead of units, when they are too large for a task: take them from the reviewed file collection/divisions/<division>.ndjson on main; requires scheme, basis and books',
          ),
        scheme: name.optional().describe('Required with units or file'),
        basis: name.optional().describe('Required with units or file'),
        books: z
          .array(name)
          .min(1)
          .optional()
          .describe(
            'Required with units or file: the books whose blocks are replaced',
          ),
      })
      .refine(
        a =>
          (a.units === undefined && a.file === undefined) ||
          (a.scheme !== undefined &&
            a.basis !== undefined &&
            a.books !== undefined),
        requires('scheme, basis and books', 'units or file'),
      )
      .refine(a => a.units === undefined || a.file === undefined, {
        message: 'give units or file, not both',
        path: ['file'],
      })
      .refine(a => a.file === undefined || DIVISION_ID.test(a.division), {
        message: `division must match ${DIVISION_ID} with file`,
        path: ['division'],
      }),
  ),
  scheme: entry(
    'Change a reference-scheme map.',
    'none',
    z.strictObject({
      scheme: name.describe('Scheme id'),
      name: name.optional(),
      basis: name.optional(),
      tok: name.optional(),
      set: lines.optional().describe('Map lines to add or replace'),
      remove: z
        .array(z.tuple([name, z.int().min(0)]))
        .optional()
        .describe('Map lines to remove as [native label, fragment index]'),
      from: sourceId
        .optional()
        .describe('Merge the correspondences this source supplies'),
    }),
  ),
  extract: entry(
    "Read-only: return a source's stored records or supplied elements for one evidence object.",
    'source',
    z.strictObject({
      object: name.describe('Evidence key part, such as a chapter label'),
      what: z.enum(['records', 'elements']),
      from: name.optional().describe('Label or id of the first record'),
      start: z
        .int()
        .min(0)
        .optional()
        .describe('The next value of a previous extract'),
    }),
  ),
  remove: entry(
    'Remove the source from availability and its index rows on the owner decision.',
    'source',
    z.strictObject({decision}),
  ),
  cleanup: entry(
    "Delete a removed source's objects; with purge, also its preserved material.",
    'source',
    z
      .strictObject({
        purge: z
          .boolean()
          .optional()
          .describe(
            'Also delete records, inputs and prepared copies; requires decision',
          ),
        decision: decision.optional().describe('Required with purge'),
      })
      .refine(
        a => !a.purge || a.decision !== undefined,
        requires('decision', 'purge'),
      ),
  ),
} as const satisfies Record<string, Entry>;

export type OperationName = keyof typeof OPERATIONS;
export const OPERATION_NAMES = Object.keys(OPERATIONS) as OperationName[];
const REMOVAL: readonly OperationName[] = ['remove', 'cleanup'];

export interface Step {
  op: OperationName;
  source?: string;
  args: Record<string, unknown>;
}

/** The result form a run writes and Control returns (§2.3). */
export type ErrorCode =
  | 'input'
  | 'rights'
  | 'upstream'
  | 'spec'
  | 'correction'
  | 'division'
  | 'check'
  | 'address'
  | 'rows'
  | 'limit'
  | 'provider'
  | 'internal';

export interface StepResult {
  i: number;
  op: OperationName;
  source?: string;
  outcome?: 'ok' | 'failed';
  ms?: number;
  objects?: {put: number; deleted: number; unchanged: number};
  r2?: Record<string, number>;
  d1?: Record<string, number>;
  [field: string]: unknown;
}

export interface TaskResult {
  commit: string;
  started: string;
  finished?: string;
  steps: StepResult[];
  error?: {
    step: number;
    code: ErrorCode;
    message: string;
    items?: {at?: string; detail: string}[];
    total?: number;
  };
}

const utf8Bytes = (value: string) => new TextEncoder().encode(value).length;

function checkStep(raw: unknown, i: number): Step {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new Error(`step ${i}: must be an object`);
  const {op, source, args = {}, ...extra} = raw as Record<string, unknown>;
  if (Object.keys(extra).length)
    throw new Error(`step ${i}: unknown field ${Object.keys(extra)[0]}`);
  if (typeof op !== 'string' || !Object.hasOwn(OPERATIONS, op))
    throw new Error(`step ${i}: unknown operation ${String(op)}`);
  const entry: Entry = OPERATIONS[op as OperationName];
  if (entry.target === 'source') {
    if (typeof source !== 'string' || !SOURCE_ID.test(source))
      throw new Error(`step ${i} (${op}): source must match ${SOURCE_ID}`);
  } else if (source !== undefined) {
    throw new Error(`step ${i} (${op}): takes no source`);
  }
  const parsed = entry.args.safeParse(args);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const at = issue.path.length ? ` ${issue.path.join('.')}` : '';
    throw new Error(`step ${i} (${op}): args${at}: ${issue.message}`);
  }
  return {
    op: op as OperationName,
    ...(source === undefined ? {} : {source: source as string}),
    args: parsed.data as Record<string, unknown>,
  };
}

/**
 * Validate a task's steps against the registry: registered operations, their
 * targets and arguments, a removal kept apart from other steps, and the task's
 * size with its note. Throws an Error with a located, safe message.
 */
export function validateSteps(steps: unknown, note = ''): Step[] {
  if (!Array.isArray(steps)) throw new Error('steps must be an array');
  const checked = steps.map(checkStep);
  const removal = checked.filter(s => REMOVAL.includes(s.op)).length;
  if (removal && removal !== checked.length)
    throw new Error('remove and cleanup must form a removal task of their own');
  if (utf8Bytes(note) + utf8Bytes(JSON.stringify(checked)) > MAX_TASK_BYTES)
    throw new Error(`note and steps exceed ${MAX_TASK_BYTES} bytes`);
  return checked;
}

/** The registry entries shown to the host by the `operations` tool. */
export function describeOperations() {
  return OPERATION_NAMES.map(name => {
    const {purpose, target, args} = OPERATIONS[name] as Entry;
    return {name, purpose, target, args: z.toJSONSchema(args)};
  });
}
