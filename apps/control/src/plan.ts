/**
 * Task planning and the next action (Control MCP and Task Execution §2.8):
 * the rules that follow from the recorded source state and the operations,
 * applied before a task starts. Reads only; the plan hash is stored nowhere.
 */
import {
  hasCurrentAcceptance,
  hasCurrentPreparation,
  type SourceManifest,
} from '@css/contracts/src/data/manifest.ts';
import {guidanceCode} from '@css/platform/src/index.ts';
import {validateSteps, type Step, type TaskResult} from './registry.ts';
import {allManifests, readManifest, type ManifestBucket} from './sources.ts';
import {
  admissionMark,
  openCandidates,
  readTask,
  type Sql,
  type Status,
  type TaskRow,
} from './tasks.ts';

export type PlanCode = 'invalid_input' | 'not_found' | 'prerequisite' | 'busy';

/** A refused plan: the code and a message naming the step and the rule. */
export class PlanError extends Error {
  readonly code: PlanCode;

  constructor(code: PlanCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface PlanInput {
  note: string;
  steps: unknown[];
  reissues?: string;
}

export interface PlanContext {
  instance: string;
  sql: Sql;
  bucket: ManifestBucket;
  now: Date;
  /** The current status of a task row, reading its run where needed. */
  statusOf: (row: TaskRow) => Promise<Status>;
}

export interface Plan {
  plan: string;
  note: string;
  steps: Step[];
  derived: {step: number; reason: string}[];
  reissues: string | null;
  cutoff: string | null;
}

/** The predicted state of one source (§2.8). */
interface State {
  exists: boolean;
  removed: boolean;
  inputs: boolean;
  basis: boolean;
  passed: boolean;
  valuable: boolean;
  accepted: boolean;
  prepared: boolean;
  indexed: boolean;
  restored: boolean;
  replaces: string | null;
}

const OPEN: readonly Status[] = ['waiting', 'running', 'unconfirmed'];
const REISSUABLE: readonly Status[] = [
  'failed',
  'failed before claim',
  'not started',
  'cancelled',
];
/** The longest wait of a queued run (24 hours) and the run limit, with margin. */
const OPEN_WINDOW_MS = 48 * 3600 * 1000;

const structural = (step: Step) =>
  step.op === 'division' || step.op === 'scheme';
/** A step that makes the sources naming its division or scheme absent. */
const restructures = (step: Step) =>
  step.op === 'scheme' ||
  (step.op === 'division' && ('units' in step.args || 'file' in step.args));

/** Every source a step names: its target, the replaced source and a scheme's `from`. */
function named(step: Step): string[] {
  const ids = step.source === undefined ? [] : [step.source];
  if (step.op === 'register' && typeof step.args.replaces === 'string')
    ids.push(step.args.replaces);
  if (step.op === 'scheme' && typeof step.args.from === 'string')
    ids.push(step.args.from);
  return ids;
}

function stateOf(m: SourceManifest | null): State {
  const state: State = {
    exists: false,
    removed: false,
    inputs: false,
    basis: false,
    passed: false,
    valuable: false,
    accepted: false,
    prepared: false,
    indexed: false,
    restored: false,
    replaces: null,
  };
  if (!m) return state;
  return {
    ...state,
    exists: true,
    removed: Boolean(m.removed),
    inputs: m.inputs.length > 0,
    basis: m.basis.length > 0 && hasCurrentPreparation(m),
    passed: hasCurrentAcceptance(m),
    valuable: m.valuable,
    accepted: Boolean(m.accepted),
    prepared: Boolean(m.accepted?.prepared),
    indexed: Boolean(m.indexed),
    replaces: typeof m.replaces === 'string' ? m.replaces : null,
  };
}

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

async function reissued(ctx: PlanContext, id: string) {
  const row = await readTask(ctx.sql, id);
  if (!row) throw new PlanError('not_found', `no task ${id}`);
  const status = await ctx.statusOf(row);
  if (!REISSUABLE.includes(status))
    throw new PlanError(
      'prerequisite',
      `reissues: task ${id} is ${status}; ${status === 'done' ? 'it is done' : 'wait for it or cancel it first'}`,
    );
  return row;
}

/** Refuse a task that overlaps an unfinished one (§2.8, step 3); returns the admission mark read first. */
async function checkOverlap(ctx: PlanContext, steps: Step[]): Promise<number> {
  const ids = new Set(steps.flatMap(named));
  const structure = steps.some(structural);
  const since = iso(new Date(ctx.now.getTime() - OPEN_WINDOW_MS));
  const mark = await admissionMark(ctx.sql);
  for (const row of await openCandidates(ctx.sql, since)) {
    const other = JSON.parse(row.steps) as Step[];
    const shared = other.flatMap(named).find(id => ids.has(id));
    const viaStructure =
      (structure || other.some(structural)) &&
      steps.length > 0 &&
      other.length > 0;
    if (!shared && !viaStructure) continue;
    const status = await ctx.statusOf(row);
    if (!OPEN.includes(status)) continue;
    throw new PlanError(
      'busy',
      `task ${row.id} is ${status} and ${shared ? `also names ${shared}` : 'changes or depends on the shared structure'}; plan this task after it is done${status === 'unconfirmed' ? ', or cancel it' : ''}`,
    );
  }
  return mark;
}

/** Read the manifests planning needs: the named sources, or all with a structure change. */
async function manifests(bucket: ManifestBucket, steps: Step[]) {
  const read = new Map<string, SourceManifest | null>();
  if (steps.some(restructures))
    for (const m of await allManifests(bucket)) read.set(m.id, m);
  for (const id of new Set(steps.flatMap(named)))
    if (!read.has(id)) read.set(id, await readManifest(bucket, id));
  return read;
}

type Lookup = (id: string) => State;
type Args = Record<string, unknown>;
/** One operation's prerequisites and predicted effect: a refusal, or nothing after updating `s`. */
type Rule = (s: State, args: Args, state: Lookup) => string | undefined;

const unavailable = (s: State) => !s.exists || s.removed;

function registerRefusal(s: State, args: Args, state: Lookup) {
  if (!s.exists && !args.admission)
    return 'creating the manifest needs admission';
  if (s.removed && !args.admission)
    return 'admitting a removed source again needs admission';
  const replaces = args.replaces;
  if (typeof replaces === 'string') {
    // An existing manifest accepts only its own `replaces` again: the replay of a lost result.
    if (s.exists && s.replaces !== replaces)
      return 'replaces is only for a new source';
    if (!s.exists && unavailable(state(replaces)))
      return `replaces: ${replaces} has no manifest or is removed`;
  }
  if (args.valuable === true && !s.valuable && s.accepted && !s.passed)
    return 'acceptance is not passed; make the source valuable after its next check passes';
  return undefined;
}

function register(s: State, args: Args, state: Lookup) {
  const refusal = registerRefusal(s, args, state);
  if (refusal) return refusal;
  if (!s.exists && typeof args.replaces === 'string')
    s.replaces = args.replaces;
  s.exists = true;
  s.removed = false;
  if (typeof args.valuable === 'boolean') {
    // Placement copies the accepted evidence when a source becomes valuable.
    s.prepared = args.valuable && (s.prepared || s.accepted);
    s.valuable = args.valuable;
  }
  if (args.pins) s.passed = false;
  return undefined;
}

/** The rules of §2.8 for steps that target a source. */
const RULES: Partial<Record<Step['op'], Rule>> = {
  register,
  acquire: s => {
    s.inputs = true;
    return undefined;
  },
  record: (s, args) => {
    if (args.file !== 'word-spans') s.passed = false;
    return undefined;
  },
  supersede: s => {
    s.passed = false;
    return undefined;
  },
  remove: s => {
    Object.assign(s, {passed: false, removed: true});
    return undefined;
  },
  prepare: s =>
    s.inputs
      ? void Object.assign(s, {basis: true, passed: false})
      : 'the source has no inputs; acquire first',
  restore: s =>
    s.valuable && s.prepared
      ? void Object.assign(s, {basis: true, restored: true, passed: false})
      : 'restore needs a valuable source with an accepted prepared copy',
  check: (s, args) => {
    if (!s.basis) return 'nothing is prepared; prepare first';
    if (s.restored && !args.force) return 'after restore, check needs force';
    // A pass records `accepted`, with the prepared copy of a valuable source.
    Object.assign(s, {
      passed: true,
      restored: false,
      accepted: true,
      prepared: s.valuable,
    });
    return undefined;
  },
  index: s =>
    s.passed
      ? undefined
      : 'acceptance is not passed at this step; check the source first',
  cleanup: s =>
    s.removed ? undefined : 'the source is not removed; remove it first',
};

/** The rules every step shares: structure before index, `from`, and an existing, unremoved source. */
function common(step: Step, i: number, last: number, state: Lookup) {
  if (step.op === 'index' && i < last)
    return 'index comes after every division and scheme step of the task';
  const from = step.op === 'scheme' ? step.args.from : undefined;
  if (typeof from === 'string' && unavailable(state(from)))
    return `from: ${from} has no manifest or is removed`;
  if (step.source === undefined || step.op === 'register') return undefined;
  const s = state(step.source);
  if (!s.exists) return 'the source has no manifest; register it first';
  if (s.removed && step.op !== 'remove' && step.op !== 'cleanup')
    return 'the source is removed; register it with admission to admit it again';
  return undefined;
}

/** Walk the steps over the predicted state; throws `prerequisite` at the first rule broken. */
function walk(steps: Step[], states: Map<string, State>) {
  const last = steps.findLastIndex(structural);
  const state: Lookup = id => {
    if (!states.has(id)) states.set(id, stateOf(null));
    return states.get(id)!;
  };
  steps.forEach((step, i) => {
    const rule = RULES[step.op];
    const refusal =
      common(step, i, last, state) ??
      (step.source !== undefined && rule
        ? rule(state(step.source), step.args, state)
        : undefined);
    if (refusal)
      throw new PlanError(
        'prerequisite',
        `step ${i} (${step.op}${step.source ? ` ${step.source}` : ''}): ${refusal}`,
      );
  });
}

/** The sources each structure step makes absent, with the reason (§2.8). */
function affectedBy(steps: Step[], read: Map<string, SourceManifest | null>) {
  const reasons = new Map<string, string>();
  for (const step of steps.filter(restructures)) {
    const division = step.op === 'division';
    const name = String(division ? step.args.division : step.args.scheme);
    for (const m of read.values())
      if (
        m &&
        !m.removed &&
        !reasons.has(m.id) &&
        (division ? m.division === name : m.schemes.includes(name))
      )
        reasons.set(m.id, `affected by ${step.op} ${name}`);
  }
  return reasons;
}

/** Append one `index` per available source a structure step makes absent (§2.8). */
function derive(
  steps: Step[],
  read: Map<string, SourceManifest | null>,
  states: Map<string, State>,
) {
  const last = steps.findLastIndex(restructures);
  if (last < 0) return [];
  const reasons = affectedBy(steps, read);
  const indexed = new Set(
    steps
      .slice(last + 1)
      .filter(s => s.op === 'index')
      .map(s => s.source),
  );
  const derived: Plan['derived'] = [];
  const candidates = [...reasons.keys()]
    .map(id => read.get(id)!)
    .sort((a, b) => a.no - b.no);
  for (const m of candidates) {
    const end = states.get(m.id) ?? stateOf(m);
    if (!m.indexed || indexed.has(m.id) || !end.passed || end.removed) continue;
    derived.push({step: steps.length, reason: reasons.get(m.id)!});
    steps.push({op: 'index', source: m.id, args: {}});
  }
  return derived;
}

/** Every manifest planning read, whole, by source in ID order, for the plan hash. */
function snapshot(read: Map<string, SourceManifest | null>) {
  return [...read.keys()].sort().map(id => [id, read.get(id) ?? null]);
}

/** Plan a task (§2.8): validate, check reissue and overlap, walk, derive, hash. */
export async function planTask(
  ctx: PlanContext,
  input: PlanInput,
): Promise<{plan: Plan; mark: number}> {
  let steps: Step[];
  try {
    steps = validateSteps(input.steps, input.note);
  } catch (error) {
    throw new PlanError('invalid_input', (error as Error).message);
  }
  const reissues = input.reissues ?? null;
  const cutoff = reissues ? (await reissued(ctx, reissues)).cutoff : null;
  const mark = await checkOverlap(ctx, steps);
  const read = await manifests(ctx.bucket, steps);
  const states = new Map(
    [...read].map(([id, m]) => [id, stateOf(m)] as [string, State]),
  );
  const start = snapshot(read);
  walk(steps, states);
  const derived = derive(steps, read, states);
  try {
    steps = validateSteps(steps, input.note);
  } catch (error) {
    throw new PlanError('invalid_input', (error as Error).message);
  }
  const plan = await guidanceCode(
    'plan',
    JSON.stringify([ctx.instance, input.note, steps, reissues, cutoff, start]),
  );
  return {
    plan: {plan, note: input.note, steps, derived, reissues, cutoff},
    mark,
  };
}

export type Next =
  | {action: 'wait'}
  | {action: 'none'}
  | {action: 'wait or cancel'; reissue: Reissue}
  | {action: 'reissue'; reissue: Reissue; code?: string; not_before?: string};

interface Reissue {
  note: string;
  steps: Step[];
  reissues: string;
}

/** The first 00:00 UTC after a time. */
function nextMidnight(time: string): string {
  const d = new Date(time);
  return iso(
    new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)),
  );
}

/** The next action for one task (§2.8): wait, cancel, reissue the remaining steps, or none. */
export function nextAction(row: TaskRow, status: Status): Next {
  if (status === 'waiting' || status === 'running') return {action: 'wait'};
  if (status === 'done' || status === 'cancelled') return {action: 'none'};
  const steps = JSON.parse(row.steps) as Step[];
  const result = row.result ? (JSON.parse(row.result) as TaskResult) : null;
  const ok = new Set(
    (result?.steps ?? []).filter(s => s.outcome === 'ok').map(s => s.i),
  );
  const first = steps.findIndex((_, i) => !ok.has(i));
  if (first < 0) return {action: 'none'};
  const reissue = {note: row.note, steps: steps.slice(first), reissues: row.id};
  if (status === 'unconfirmed') return {action: 'wait or cancel', reissue};
  const code = result?.error?.code;
  return {
    action: 'reissue',
    reissue,
    ...(code ? {code} : {}),
    ...(code === 'limit' ? {not_before: nextMidnight(row.updated)} : {}),
  };
}
