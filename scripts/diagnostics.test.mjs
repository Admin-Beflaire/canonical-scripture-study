import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyPrivateState} from './state-backend.mjs';
import {
  DiagnosticError,
  httpFailure,
  runProcess,
  reportFailure,
} from './diagnostics.mjs';

test('Terraform state requires affirmative managed and custom domain readback', async () => {
  const verify = (managed, custom) =>
    verifyPrivateState('https://example.invalid/state', async url =>
      url.endsWith('/managed') ? managed : custom,
    );
  const privateManaged = {success: true, result: {enabled: false}};
  const privateCustom = {success: true, result: {domains: []}};
  await verify(privateManaged, privateCustom);
  for (const bad of [
    {success: true, result: {enabled: true}},
    {success: false},
    {success: true, result: {}},
  ]) {
    await assert.rejects(verify(bad, privateCustom), DiagnosticError);
  }
  for (const bad of [
    {success: true, result: {domains: [{enabled: true}]}},
    {success: true, result: {domains: [{enabled: false}]}},
    {success: true, result: {}},
    {success: false},
  ]) {
    await assert.rejects(verify(privateManaged, bad), DiagnosticError);
  }
  await assert.rejects(
    verifyPrivateState('https://example.invalid/state', async () => {
      throw httpFailure('read domain', 403);
    }),
    DiagnosticError,
  );
});

test('failure diagnostics preserve safe status and process reasons without raw secrets', () => {
  const captured = [];
  const prior = console.error;
  const priorExit = process.exitCode;
  console.error = line => captured.push(line);
  try {
    reportFailure(
      'provision',
      'read state',
      httpFailure('read state', 403, {
        errors: [{code: 10000, message: 'PRIVATE_VALUE'}],
      }),
    );
    try {
      runProcess('terraform apply', process.execPath, [
        '-e',
        'console.error("HTTP status 403 AccessDenied PRIVATE_VALUE"); process.exit(7)',
      ]);
      assert.fail('expected process failure');
    } catch (error) {
      assert.ok(error instanceof DiagnosticError);
      reportFailure(
        'provision',
        'apply',
        error,
        'uncertain; reconcile actual state',
      );
    }
    const records = captured.map(JSON.parse);
    assert.equal(records[0].httpStatus, 403);
    assert.deepEqual(records[0].providerCodes, [10000]);
    assert.equal(records[1].exitCode, 7);
    assert.deepEqual(records[1].httpStatuses, [403]);
    assert.match(records[1].reason, /authorization refused/);
    assert.match(records[1].outcome, /uncertain/);
    assert.ok(!captured.join('').includes('PRIVATE_VALUE'));
  } finally {
    console.error = prior;
    process.exitCode = priorExit;
  }
});
