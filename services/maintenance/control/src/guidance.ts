/** Everything Control tells an AI host: server instructions, tool and field descriptions and
 *  the texts of its skills. A skill is an addition: every rule in one is also complete in the
 *  instructions or in a tool's or field's description. Hosts cut long text, so the order
 *  matters: the instructions open with the rules that must never be lost (first 512
 *  characters), hold all that is needed within 2,048, and add only background that may be
 *  missed up to 4,096. A rule for one tool or field lives in its description. */

/** The longest decision reference request_task accepts; the guidance quotes the same number. */
export const DECISION_REF_MAX = 200;
export const GUIDANCE_VERSION = 'control-guidance/9';

export const ADMISSION_RULE =
  'An instruction to run a task alone does not admit a source. Ask if admission is missing.';

/** The rules that the instructions, the descriptions, the answers and the skills share, each
 *  said once. */
export const OWNER_INSTRUCTION =
  "Use Control only on the owner's instruction. It covers every step in scope.";
export const RECIPE_FIRST =
  'For a fetch, analysis or build, start with get_recipe and send its requests to request_task.';
export const NEVER_INVENT =
  "Never guess IDs or values and never create an approval. Use the owner's decision references.";
export const ASK_LISTED =
  'For needs_information, ask only for listed answers missing from the instruction or approved plan.';
export const REPORT =
  'Report to the owner plainly and separately: received, prepared, quality-checked, scope-checked, partial or current.';

export const ANALYSE_SOURCE =
  'Before writing a build recipe for a new source, call get_recipe with its fetch recipe and analyse: true. The request inspects a kept original, fetching first only if required and authorized by the owner.';
export const ANALYSIS_REPORT =
  'When the task is completed, call get_task with its task_id and follow the report cursor with the same task_id.';
export const ANALYSIS_JUDGEMENT =
  'Record the judgement on the design work issue and link it from the build recipe PR. Fill in: data kind; format; extent and gaps; capabilities; applicable index kinds (source text/search, word/language, span navigation, relationships) and any other need; existing or new adapter; whether reader reference mapping is needed and from what; expected D1 rows, D1 bytes and R2 bytes against the 500 MB D1 budget; admission notices and restrictions.';
export const BELONGING =
  'Adding, refreshing or correcting a source runs every build recipe that belongs to it: call get_recipe for each one the notes name, in the stated order.';
export const PREPARE =
  'When the owner wants a build prepared without making it current, give get_recipe prepare_only, on every get_recipe call for that instruction, and add no select.';
export const EMPTY_LIST =
  'An empty requests list means there is nothing to send: tell the owner what the notes say.';
export const NO_RECIPE =
  'A source, statement or study package without a recipe cannot be a task: say that there is no recipe; writing one is repository work.';
export const STATEMENT_NEEDS =
  "A statement build needs the owner's statement approval.";
export const CANDIDATE =
  'To make a prepared build current, find its task with get_task and send request_task with steps ["select"] and constraints.candidate, without inputs. Make several prepared builds of one source current in their run_order.';
export const PUBLISH =
  'Publishing is one guarded step per scope: a candidate that is stale, cancelled, excluded or refers to an object being deleted is refused and current data stays unchanged. If a result is unresolved, nothing is assumed: send a validate_restore task.';
export const CORRECT =
  'A small correction changes only the rows Preparation proposed, on the active generation, in one guarded step; a stale or changed basis refuses it.';
export const DEPENDENTS =
  'After a source scope changes, get_task lists the packages that withhold entries of it. Control does not rewrite them: build and publish a refreshed package to show them again. Packages with no stale entry are untouched.';

export const NEW_VERSION =
  'A newer version of a source is a new exact source revision; it becomes current only through its own checked select. Adding it beside the old one and removing the old one are separate instructions that only the owner gives.';

export const REMOVE =
  'To remove a source, use get_recipe with find to match current revisions to the instruction or approved plan. Ask only if the target is unclear. Send request_task with steps ["remove"], those source revisions as inputs and the owner\'s exclusion decision. The withdrawal is durable and takes effect at once; stored objects are retired later by cleanup.';
export const EXCLUDE =
  'Add an exclusion decision only when the owner decided to keep the source out, one per source revision.';
export const ROLLBACK =
  'To go back to an earlier published generation of a scope, send request_task with steps ["restore_scope"] and constraints.restore as [{scope_id, generation}]. Only a generation that was published can be restored, and withdrawn sources stay withdrawn.';
export const VALIDATE =
  'After a database restore, send request_task with steps ["validate_restore"]: it applies current withdrawals first, replays only committed publications, keeps an outcome it cannot prove unresolved and withholds that scope until it is repaired.';

export const FOLLOW =
  "get_task lists the tasks, or shows one task's state, checks and progress.";
export const CONTROL_RULE =
  'control_task pauses, cancels or resumes: pass the revision you last read; a conflict means the task changed, so read it again before deciding.';
export const SUPERSEDE =
  'To change the instruction of an unfinished task, read it with get_task, then send the new request with a new request_key and its ID in supersedes.';
export const TIDY =
  'When enabled, cleanup runs automatically in a bounded round independently of task changes and status; Candidate progression does not itself authorize cleanup. Use tidy_objects only when the owner explicitly asks for additional cleanup; more means another bounded round may help.';

export const SEND_IN_ORDER =
  'Send the requests in the listed order, one task each with its own request_key, and each only after the one before is done.';
export const DONE =
  'A task is done when get_task shows it completed. A build prepared with prepare_only is done when get_task shows it checked, with the quality and scope checks passed: go on from there without select.';
export const TURN =
  "Send a recipe's requests only in its turn: after every recipe before it in run_order is done for this instruction and, where alternatives are listed, after the owner chose it.";
export const ALREADY_OBTAINED =
  'Already obtained: the original is kept and its recorded admission still applies, so there is nothing to send.';
export const ASK_FIRST =
  'Resolve owner_decisions from the instruction or approved plan before sending. Ask only for missing decisions.';
export const admissionQuestion = (id: string, why: string) =>
  `Does the owner admit ${id}? ${why[0].toUpperCase()}${why.slice(1)}. His decision goes in decision_refs: kind "admission", subject "${id}".`;
export const exclusionQuestion = (id: string) =>
  `The owner excluded ${id}, which covers a source of this build. Does he lift that exclusion? Only his decision in decision_refs (kind "exclusion", subject "${id}") on the request lifts it.`;
/** What the recipes earlier in run_order mean for this one. A recipe that reads current outputs
 *  cannot use earlier builds that are only prepared, and preparing never makes anything current. */
function beforeThis(
  recipe: string,
  earlier: string[],
  prepareOnly: boolean,
  readsCurrent: boolean,
) {
  if (!earlier.length) return null;
  const names = earlier.join(' and ');
  if (prepareOnly && readsCurrent)
    return {
      first: false,
      text: `The outputs of ${names} must already be current; this request makes nothing current. If its task is blocked because one is not, tell the owner what is missing.`,
    };
  const mode = prepareOnly ? ' with prepare_only' : '';
  const done = prepareOnly
    ? 'checked, with quality and scope passed'
    : 'completed';
  return {
    first: true,
    text: `Before this recipe, ${names} must be done for this instruction (get_task shows ${done}). Where that is not so, call get_recipe for ${names}${mode} and run it, then call get_recipe for ${recipe}${mode} again and go by that newer answer.`,
  };
}
/** What to do with the requests of one recipe, in agreement with its run_order and
 *  alternatives: what has to happen first, then what to ask and send. A later recipe is asked
 *  about only once the earlier ones are done, since they change what is left to ask. */
export function nextAction(
  found: {
    recipe: string;
    requests: unknown[];
    owner_decisions: unknown[];
    run_order?: string[];
    alternatives?: string[];
    reads_current?: boolean;
  },
  prepareOnly: boolean,
) {
  const count = found.requests.length;
  if (!count) return 'There is nothing to send; read the notes.';
  const {recipe, run_order = [], alternatives = []} = found;
  const earlier = run_order.slice(0, Math.max(0, run_order.indexOf(recipe)));
  const before = beforeThis(
    recipe,
    earlier,
    prepareOnly,
    !!found.reads_current,
  );
  const what =
    count === 1
      ? 'the request below'
      : `the ${count} requests below, in order,`;
  return [
    ...(alternatives.length
      ? [
          `Use the owner's choice of ${recipe} or ${alternatives.join(', ')} from the instruction or approved plan. Ask only if the choice is missing. Use this answer only for ${recipe}.`,
        ]
      : []),
    ...(before ? [before.text] : []),
    ...(found.owner_decisions.length ? [ASK_FIRST] : []),
    `${before?.first ? 'Then send' : 'Send'} ${what} to request_task.`,
  ].join(' ');
}
export const STATEMENT_QUESTION =
  'Which statement name and version does the owner approve? His approval goes in decision_refs: kind "statement", with name and version.';
export const unlistedNote = (kind: string, id: string) =>
  `No fetch recipe on main lists ${kind} ${id}; ask the owner how that original is obtained.`;
export const runOrderNote = (names: string[]) =>
  `These recipes read the same original for the same part and give other capabilities: ${names.join(', ')}. Adding, refreshing or correcting the source runs each, in this order, with get_recipe for each.`;
export const LOOKUP_LAST =
  "A build that replaces a book's text or reader references takes that book's passage lookup out of the release; the lookup recipe comes last in the book's run_order, so finish the run order to prepare it again.";
export const READS_CURRENT =
  "A passage lookup reads the book's current text and reader outputs: the recipes before it in run_order must already be current when it is built. With prepare_only, send the lookup alone and make nothing current; if its task is blocked because one of them is not current, tell the owner what is missing. Only his instruction or decision makes them current.";
export const lookupNote = (id: string) =>
  `Passage lookup ${id} left the release because an output it relies on was replaced; run the book's lookup recipe, last in its run_order.`;
export const alternativesNote = (id: string, others: string[]) =>
  `${others.join(', ')} gives the same capabilities over the same extent as ${id}: use the choice in the instruction or approved plan and ask only if it is missing.`;

/** The skills, one for each kind of request; skills.ts holds their texts. */
export const SKILL_NAMES = {
  'add-source':
    'add, refresh, correct or replace a source, fetch, analyse, prepare, make current',
  'remove-source': 'remove a source',
  'restore-data': 'restore a scope generation, validate a restore',
  'follow-tasks': 'status, pause, cancel, resume, change, clean up',
} as const;
export const SKILL_ROUTE =
  'Native skills and get_guidance give identical text; use one. Report only evidence the host exposes; never invent a manifest address.';
const READ_SKILL =
  'Load the skill first via skills, resources/read (skill://<name>/SKILL.md), or get_guidance with topic set to its name. Tool and field descriptions also give the rules.';
const SKILL_ROUTES = `Each request belongs to one skill. ${READ_SKILL} ${Object.entries(
  SKILL_NAMES,
)
  .map(([name, covers]) => `${name} (${covers})`)
  .join('; ')}.`;

/** Needed to use Control correctly. */
const ESSENTIALS = `Canonical Scripture Study — Maintenance Control. ${OWNER_INSTRUCTION} ${RECIPE_FIRST} ${NEVER_INVENT} ${ADMISSION_RULE} ${ASK_LISTED}

${SKILL_ROUTES}

Tools (read their descriptions before the call):
- get_guidance: reads instructions or a skill.
- get_recipe (read only): lists recipes and current sources, or gives one recipe's requests in order, with exact input IDs and required owner decisions. Do not read code, designs or the repository for this.
- request_task: starts a task; one request_key per instruction.
- get_task: the task list, or one task's state, checks and progress.
- control_task: pause, cancel or resume.
- tidy_objects: extra object cleanup on instruction.

A task lists only the steps it needs, in order: fetch, build, select, or fetch then analyse; analyse may also run alone; remove, restore_scope and validate_restore each stand alone. A task that lists select publishes its checked scope at once: the owner's instruction is the permission, no second go is needed. Work runs by itself in GitHub Actions and continues without an open chat; check back with get_task, which only reads.

${REPORT}`;

/** Useful to explain what a task is doing; correct use does not depend on it. */
const BACKGROUND = `${SKILL_ROUTE}

How a task runs:
- Each unit's result starts the next, and failed units are retried up to three times. An input that is not registered is not retried: the task is blocked at once and the message names it.
- When every unit of a build has passed the quality check, Control checks the scope itself: the staged generation is the pinned one and the checked candidate, of a source revision the task names, and not withdrawn. A failed check blocks the task with the reasons and leaves current data unchanged.
- ${CORRECT} ${DEPENDENTS} ${NEW_VERSION}
- ${PUBLISH}
- Pause, cancel and resume keep finished work; a result that arrives late for a cancelled task is never used.`;

/** Sent on initialize. */
export const CONTROL_INSTRUCTIONS = `${ESSENTIALS}\n\n${BACKGROUND}\n\nGuidance: ${GUIDANCE_VERSION}.`;

export const TOOL_DESCRIPTIONS = {
  request_task: `${OWNER_INSTRUCTION} ${RECIPE_FIRST} Skill: add-source for fetch, analysis, build or publication; remove-source for removal; restore-data for restoring a scope generation or validating a restore; follow-tasks for changing an unfinished task. ${READ_SKILL} Start a Maintenance task from the owner's instruction, or return the existing task for a repeated request key. Add request_key, the instruction and the owner's decision references to each request. Select, remove, restore_scope and validate_restore on their own have no recipe. Returns the task ID and state, or the information still needed. ${NEVER_INVENT} ${ASK_LISTED} ${STATEMENT_NEEDS} ${CANDIDATE} ${REMOVE}`,
  get_task: `Skill: follow-tasks for status or changing an unfinished task; add-source for an analysis report or publishing a prepared build. ${READ_SKILL} ${FOLLOW} Without task_id: open and recent tasks (newest first, bounded pages; pass the returned cursor for the next page). With task_id: requested, completed and remaining scope, jobs, checks, publication, packages that withhold entries, limitations and whether data became current. It only reads and writes nothing. For a completed analysis, returns a bounded analysis_report page. ${ANALYSIS_REPORT} ${REPORT}`,
  get_recipe: `Read only. Skill: add-source for fetching, analysing, building or replacing a source; remove-source when looking up what to remove. ${READ_SKILL} Without recipe: list recipe IDs, optionally filtered by a word (such as a book or source name). With find, also page through matching current source revisions with their capabilities and extent. With recipe: whether it fetches, analyses or builds, requests (the request_task fields to send: steps, constraints, extent, capabilities, exact input IDs) and owner_decisions (decisions needed before sending). A build's requests fetch each original that is not kept, build and select; with prepare_only none selects. With analyse: true use a fetch recipe. ${EMPTY_LIST} ${ASK_FIRST} ${TURN} ${SEND_IN_ORDER} ${DONE} ${BELONGING} ${PREPARE} ${NO_RECIPE}`,
  tidy_objects: `${OWNER_INSTRUCTION} Skill: follow-tasks. ${READ_SKILL} Retire abandoned or obsolete staging after its retention window, then unprotected objects: mark them, claim them with a guarded step, delete the bytes, confirm they are gone and keep the record so the key is never reused. Each call does a bounded part. ${TIDY} Changes no task or selected scope.`,
  control_task: `${OWNER_INSTRUCTION} Skill: follow-tasks. ${READ_SKILL} ${CONTROL_RULE} Pause stops new units and promotion; cancel also stops running ones; resume continues only unfinished units. Saved outputs are kept.`,
};

/** request_task's fields. */
export const FIELD_DESCRIPTIONS = {
  request_key:
    'Short stable key, one per instruction. Repeating it with the same scope safely returns the same task; a changed instruction needs a new key.',
  instruction: "The owner's instruction in his own words.",
  steps:
    'The steps this task needs, in order, and nothing more. fetch keeps an original (recipe in constraints.fetch_recipe). analyse inspects a kept original using that fetch recipe, alone or after fetch. It prepares and selects nothing. build makes checked outputs (recipe in constraints.recipe). select publishes the checked scope; without it a build ends checked and waits, and a later task with only select and constraints.candidate, no inputs, publishes it. Examples: ["fetch"], ["analyse"], ["fetch","analyse"], ["build","select"], ["fetch","build","select"], ["select"]. Each of these stands alone: remove (inputs are the source revisions to withdraw, with the owner exclusion decision_ref), restore_scope (constraints.restore lists the scopes and published generations to restore), validate_restore (applies withdrawals, replays committed publications, withholds what it cannot prove).',
  inputs:
    'For fetch, analyse and build, the exact input IDs get_recipe returns: admitted source revisions, registered artifacts or acquisition routes (a task that fetches and builds names the inputs of both). For remove, the source revisions to remove. A select, restore_scope or validate_restore task needs none.',
  extent:
    "Finite native extent. For a build, exactly the build recipe's native_extent, also when the task fetches first (the fetch keeps its original under its own recipe extent). For fetch or analyse without a build, as get_recipe returns it.",
  capabilities:
    'The outputs a build must make, only ones its recipe provides (get_recipe lists them). A task that builds nothing names none. A package build holds source references only, never answers.',
  constraints: `fetch_recipe: the reviewed fetch recipe a fetch or analyse step uses. recipe: the reviewed recipe a build step runs. scope_id: only when the recipe does not identify one registered scope. candidate: the task ID of the checked build to publish. restore: with restore_scope, [{scope_id, generation}] of published generations. ${NEW_VERSION}`,
  decision_refs: `Owner decisions he gave you; never create one. admission: subject is the input id, ref a short reference to his decision to admit that source (for example the issue or comment recording it, at most ${DECISION_REF_MAX} characters). ${ADMISSION_RULE} exclusion: only for an exclusion the owner decided, one per source revision as subject; on a remove it withdraws that source durably and keeps it out of every later publication and restore, and on a later build it lifts that. ${EXCLUDE} statement: with name and version, on the build of that statement.`,
  supersedes: `ID of the unfinished task this request replaces: a changed instruction, or a task blocked because it left out a recipe's input. ${SUPERSEDE}`,
};
