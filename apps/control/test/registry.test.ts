import test from 'node:test';
import assert from 'node:assert/strict';
import {
  describeOperations,
  MAX_TASK_BYTES,
  OPERATIONS,
  validateSteps,
} from '../src/registry.ts';
import {CONTROL_HEAD} from '../src/tasks.ts';
import {guidance, migrations} from './harness.ts';

test('the registry refuses unknown operations and arguments and missing decisions', () => {
  const refuses = (steps: unknown, pattern: RegExp) =>
    assert.throws(() => validateSteps(steps), pattern);
  refuses([{op: 'refresh', source: 'heb-ot'}], /step 0: unknown operation/);
  refuses([{op: 'check', source: 'heb-ot', args: {forced: true}}], /args/);
  refuses(
    [{op: 'remove', source: 'heb-ot'}],
    /step 0 \(remove\): args decision/,
  );
  refuses(
    [{op: 'remove', source: 'heb-ot', args: {decision: 'http://x.example'}}],
    /decision/,
  );
  refuses([{op: 'cleanup', source: 'heb-ot', args: {purge: true}}], /decision/);
  refuses([{op: 'prepare'}], /source must match/);
  refuses(
    [{op: 'division', source: 'heb-ot', args: {division: 'd'}}],
    /takes no source/,
  );
  refuses(
    [{op: 'division', args: {division: 'd', units: [{u: 1}]}}],
    /scheme, basis and books/,
  );
  const whole = {scheme: 's', basis: 'b', books: ['Gen'], file: true};
  for (const [args, message] of [
    [{division: 'd', file: true}, /scheme, basis and books/],
    [{...whole, division: 'd', units: []}, /not both/],
    [{...whole, division: '../d'}, /division must match/],
  ] as const)
    refuses([{op: 'division', args}], message);
  refuses(
    [
      {op: 'prepare', source: 'heb-ot'},
      {op: 'remove', source: 'heb-ot', args: {decision: 'https://x.example/1'}},
    ],
    /removal task of their own/,
  );
  refuses(
    [
      {
        op: 'record',
        source: 'heb-ot',
        args: {file: 'corrections', lines: [{t: 'x'.repeat(MAX_TASK_BYTES)}]},
      },
    ],
    /exceed/,
  );
  assert.deepEqual(validateSteps([]), []);
  assert.equal(
    validateSteps([
      {
        op: 'division',
        args: {
          division: 'd',
          units: [],
          scheme: 's',
          basis: 'b',
          books: ['Gen'],
        },
      },
    ]).length,
    1,
    'an empty replacement removes the blocks of the named books',
  );
  assert.deepEqual(
    validateSteps([
      {op: 'remove', source: 'heb-ot', args: {decision: 'https://x.example/1'}},
      {op: 'cleanup', source: 'heb-ot'},
    ]).map(s => s.op),
    ['remove', 'cleanup'],
  );
});

test('the operations tool describes every operation with a JSON schema', () => {
  const described = describeOperations();
  assert.deepEqual(
    described.map(o => o.name),
    Object.keys(OPERATIONS),
  );
  const remove = described.find(o => o.name === 'remove')!;
  assert.deepEqual((remove.args as {required?: string[]}).required, [
    'decision',
  ]);
  assert.equal(
    (remove.args as {additionalProperties?: boolean}).additionalProperties,
    false,
  );
  const units = (
    described.find(o => o.name === 'division')!.args as {
      properties: Record<string, {description?: string}>;
    }
  ).properties.units;
  assert.match(units.description!, /requires scheme, basis and books/);
});

test('the guidance examples name only registered operations and arguments', () => {
  const start = guidance.search(/^\| Work +\| Steps/m);
  const table = guidance.slice(start, guidance.indexOf('\n\n', start));
  const known = new Set<string>(Object.keys(OPERATIONS));
  for (const op of describeOperations())
    for (const field of Object.keys(
      (op.args as {properties?: object}).properties ?? {},
    ))
      known.add(field);
  const named = [...table.matchAll(/`([a-z-]+)`/g)].map(m => m[1]);
  assert.ok(named.includes('register') && named.includes('index'));
  assert.deepEqual(
    named.filter(name => !known.has(name)),
    [],
  );
});

test('the bundled control head is the last control migration', () => {
  assert.equal(CONTROL_HEAD, migrations.at(-1));
});
