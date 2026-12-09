import test from 'node:test';
import assert from 'node:assert/strict';
import {protocolHandler} from '../../packages/shared/src/platform.ts';
import {
  ADMISSION_RULE,
  ALREADY_OBTAINED,
  SEND_IN_ORDER,
} from '../../services/maintenance/control/src/guidance.ts';
import {controlServer} from '../../services/maintenance/control/src/mcp.ts';
import {retainedPins} from '../../services/maintenance/control/src/retained-pins.ts';
import {callTool} from '../shared/mcp-call.ts';
import {localD1} from './d1.ts';
import {
  bucket,
  committed,
  fetched,
  reader,
  recipeFile,
  recipeNames,
  saveSource,
  SYNTHETIC_ADMISSION,
} from './sources.ts';

const owner = 'owner@example.invalid';
const LXX = [
  'lxx-1ch-fetch',
  'stepdata-tbesg-5de0a47f',
  'direct-stepbible-lxx-1ch',
  'direct-stepbible-lxx-1ch-correction',
];

interface Decision {
  kind: string;
  subject?: string;
  question: string;
}
interface Ready {
  steps: string[];
  constraints: Record<string, string>;
  inputs: {kind: string; id: string}[];
}

/** Control over these committed recipes, an empty database and empty buckets. */
function world(...names: string[]) {
  const files = committed(...names);
  const db = localD1();
  const {stored, objects} = bucket();
  const {server, github} = reader(files);
  const env = {db, records: {...objects, create: async () => true}, objects};
  const handler = protocolHandler(
    () => controlServer(env, owner, false, github),
    false,
  );
  const ask = (args: Record<string, unknown>) =>
    callTool(handler, 'get_recipe', args);
  /** Send a request as the answer gave it, with the owner's decisions it asked for. */
  const send = (key: string, request: Ready, decisions: Decision[] = []) =>
    callTool(handler, 'request_task', {
      ...request,
      request_key: key.slice(0, 100),
      instruction: 'Do it',
      decision_refs: decisions.map(({kind, subject}) => ({
        kind,
        subject,
        ref: 'owner-decision:1',
        ...(kind === 'statement' ? {name: 'Synthetic', version: '1'} : {}),
      })),
    });
  return {files, db, stored, objects, server, github, handler, ask, send};
}

const subjects = (decisions: Decision[], kind = 'admission') =>
  decisions
    .filter(item => item.kind === kind)
    .map(item => item.subject)
    .sort();

const CASES: [recipe: string, args: object, steps: string[]][] = [
  ['lxx-1ch-fetch', {}, ['fetch']],
  ['lxx-1ch-fetch', {analyse: true}, ['fetch', 'analyse']],
  ['stepdata-tbesg-5de0a47f', {}, ['fetch']],
];

for (const [recipe, args, steps] of CASES)
  test(`get_recipe ${recipe} ${JSON.stringify(args)} gives one request request_task accepts, after the decisions it lists`, async () => {
    const w = world(...LXX);
    const answer = (await w.ask({recipe, ...args})).data;
    assert.equal(answer.requests.length, 1, JSON.stringify(answer));
    const [request] = answer.requests;
    assert.deepEqual(request.steps, steps);
    assert.deepEqual(
      subjects(answer.owner_decisions),
      request.inputs
        .map((input: {id: string}) => input.id)
        .filter((id: string) =>
          answer.owner_decisions.some((d: Decision) => d.subject === id),
        )
        .sort(),
    );
    assert.ok(answer.notes.includes(ADMISSION_RULE));
    // Without the decisions, request_task asks exactly what the answer announced.
    const asked = (await w.send(`${recipe}-early`, request)).data;
    assert.equal(asked.status, 'needs_information');
    assert.equal(asked.missing.length, answer.owner_decisions.length);
    const sent = await w.send(recipe, request, answer.owner_decisions);
    assert.equal(sent.data.status, 'created', sent.text);
    assert.deepEqual(sent.data.limitations ?? [], []);
    await w.handler.close();
  });

test('a tagged build discovers the lexicon prerequisite as well as its own acquisition', async () => {
  const w = world(...LXX);
  for (const prepare_only of [false, true]) {
    const answer = (
      await w.ask({recipe: 'direct-stepbible-lxx-1ch', prepare_only})
    ).data;
    assert.deepEqual(
      answer.requests.map((r: Ready) => r.steps),
      [['fetch'], ['fetch'], prepare_only ? ['build'] : ['build', 'select']],
    );
    assert.equal(answer.requests[0].constraints.fetch_recipe, 'lxx-1ch-fetch');
    assert.equal(
      answer.requests[1].constraints.fetch_recipe,
      'stepdata-tbesg-5de0a47f',
    );
    assert.ok(
      !answer.alternatives?.includes('direct-stepbible-lxx-1ch-correction'),
    );
  }
  await w.handler.close();
});

test('a kept original gets no fetch; a build then asks for nothing and the task is accepted', async () => {
  const w = world(...LXX);
  fetched(w.db, w.stored, w.files, 'lxx-1ch-fetch');
  fetched(w.db, w.stored, w.files, 'stepdata-tbesg-5de0a47f');
  const fetch = (await w.ask({recipe: 'lxx-1ch-fetch'})).data;
  assert.deepEqual(fetch.requests, []);
  assert.deepEqual(fetch.notes, [ALREADY_OBTAINED]);
  const kept = (await w.ask({recipe: 'direct-stepbible-lxx-1ch'})).data;
  assert.deepEqual(kept.requests[0].steps, ['build', 'select']);
  assert.deepEqual(kept.owner_decisions, []);
  const sent = await w.send('kept', kept.requests[0]);
  assert.equal(sent.data.status, 'created', sent.text);
  await w.handler.close();
});

test('retained recipes bind exact statement, aid and LXX lexicon originals', async t => {
  const aidName = 'direct-aid-lexicons';
  const statementName = 'direct-character-statement';
  const lxxName = 'direct-stepbible-lxx-1ch';
  const files = committed(aidName, statementName, lxxName);
  const aid = recipeFile(files, aidName);
  const statement = recipeFile(files, statementName);
  const lxx = recipeFile(files, lxxName);
  const sources = aid.parameters.sources as {
    source_revision: string;
    component: string;
  }[];
  const statementInput = {
    source_revision: statement.parameters.source_revision as string,
    component: statement.parameters.component,
  };
  const db = localD1();
  t.after(() => db.sqlite.close());
  const pins = Object.fromEntries(
    [...sources, statementInput].map((input, index) => {
      const revision = input.source_revision;
      const component = input.component;
      const pin = {
        locator: `originals/${revision}/${component}`,
        sha256: 'd'.repeat(64),
        byte_count: index + 1,
      };
      saveSource(db, revision, component, 'f'.repeat(64), SYNTHETIC_ADMISSION);
      db.sqlite
        .prepare('INSERT INTO control_original VALUES (?, ?, ?, ?, ?, ?)')
        .run(
          `${revision}:${component}`,
          pin.locator,
          pin.sha256,
          pin.byte_count,
          'fixture',
          'fixture',
        );
      return [revision, pin] as const;
    }),
  );
  // Compare the JSON job payload, not the SQLite fixture's row prototype.
  const wirePins = async (recipe: typeof aid) =>
    JSON.parse(JSON.stringify(await retainedPins(db, recipe)));
  assert.deepEqual(await wirePins(aid), {
    originals: Object.fromEntries(
      sources.map(input => [
        input.source_revision,
        pins[input.source_revision],
      ]),
    ),
  });
  assert.deepEqual(await wirePins(statement), {
    original: pins[statementInput.source_revision],
  });
  const lexicons = lxx.parameters.lexicon_inputs as typeof sources;
  assert.deepEqual(await wirePins(lxx), {
    lexicon_originals: Object.fromEntries(
      lexicons.map(input => [
        input.source_revision,
        pins[input.source_revision],
      ]),
    ),
  });
});

test('every target recipe answers with requests Control does not block', async () => {
  const names = recipeNames('collection/recipes/target/').filter(
    name => !name.includes('character-statement'),
  );
  const w = world(...names, ...LXX.slice(0, 2));
  const problems: string[] = [];
  for (const recipe of names) {
    const answer = (await w.ask({recipe})).data;
    if (!answer.found) problems.push(`${recipe}: ${JSON.stringify(answer)}`);
  }
  assert.deepEqual(problems, []);
  await w.handler.close();
});

test('get_recipe refuses what is not a recipe on main, a build recipe of the earlier contract and a build whose fetch recipe is not listed', async () => {
  const w = world('stepbible-tahot-sng', 'direct-stepbible-lxx-1ch');
  const missing = await w.ask({recipe: 'nothing-here'});
  assert.equal(missing.result.isError, true);
  assert.match(missing.text, /not on main/);
  const earlier = await w.ask({recipe: 'stepbible-tahot-sng'});
  assert.equal(earlier.result.isError, true);
  assert.match(earlier.text, /earlier contract/);
  const build = (await w.ask({recipe: 'direct-stepbible-lxx-1ch'})).data;
  assert.deepEqual(build.requests, []);
  assert.deepEqual(build.owner_decisions, []);
  assert.match(build.notes.join(' '), /No fetch recipe .* ask the owner/);
  assert.ok(!build.notes.includes(SEND_IN_ORDER));
  await w.handler.close();
});

/** Make these revisions' scopes active, with the capabilities each holds. */
function currentScopes(
  db: ReturnType<typeof localD1>,
  rows: [revision: string, capabilities: string[]][],
) {
  rows.forEach(([revision, capabilities], index) => {
    saveSource(db, revision, 'text', 'f'.repeat(64), SYNTHETIC_ADMISSION);
    db.sqlite.exec(`
      INSERT INTO scope(id, source_id, native_scope) VALUES ('s${index}', '${revision}:source', 'n${index}');
      INSERT INTO scope_generation(scope_id, generation, component_id, coordinate_version, format, basis_digest,
        capabilities_json, coverage_json, coverage_state, quality_receipt, command_scope_receipt)
      VALUES ('s${index}', 1, '${revision}:text', 'c', 'f', '${String(index + 1).repeat(64)}',
        '${JSON.stringify(capabilities)}', '{}', 'known_empty', 'receipt:q', 'scope:c');
      UPDATE scope SET active_generation = 1 WHERE id = 's${index}';`);
  });
}

test('find lists what current data holds from each matching source revision', async () => {
  const w = world('lxx-1ch-fetch');
  currentScopes(w.db, [
    ['text:1', ['source_context', 'word_exact']],
    ['aids:1', ['lexicon_entry']],
  ]);
  const answer = (await w.ask({find: 'TEXT'})).data;
  assert.deepEqual(answer.current_sources, [
    {
      source_revision: 'text:1',
      holds: [
        {
          scope_id: 's0',
          generation: 1,
          coverage_state: 'known_empty',
          capabilities: ['source_context', 'word_exact'],
        },
      ],
    },
  ]);
  assert.equal((await w.ask({})).data.current_sources, undefined);
  await w.handler.close();
});

test('a removal names the source revision find lists, with the exclusion decision, and Control takes it', async () => {
  const w = world('lxx-1ch-fetch');
  currentScopes(w.db, [['text:1', ['source_context']]]);
  const [listed] = (await w.ask({find: 'text'})).data.current_sources;
  const sent = await callTool(w.handler, 'request_task', {
    request_key: 'remove-text',
    instruction: 'Remove it',
    steps: ['remove'],
    inputs: [{kind: 'source_revision', id: listed.source_revision}],
    decision_refs: [
      {
        kind: 'exclusion',
        subject: listed.source_revision,
        ref: 'owner-decision:3',
      },
    ],
  });
  assert.equal(sent.data.status, 'created', sent.text);
  await w.handler.close();
});

test('get_recipe lists recipes by word, and reports an unreachable GitHub plainly', async () => {
  const w = world(...LXX);
  const listed = (await w.ask({find: 'lxx-1ch'})).data;
  assert.deepEqual(listed.recipes, [
    'direct-stepbible-lxx-1ch',
    'direct-stepbible-lxx-1ch-correction',
    'lxx-1ch-fetch',
  ]);
  w.server.state.down = true;
  for (const args of [{}, {recipe: 'direct-stepbible-lxx-1ch'}]) {
    const answer = await w.ask(args);
    assert.equal(answer.result.isError, true);
    assert.match(answer.text, /GitHub did not answer/);
  }
  await w.handler.close();
});
