import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {selectScopes} from './changed-scope.mjs';

test('workspace scope follows reverse dependency edges; docs do not select runtime checks', () => {
  const workspaces = [
    {path:'packages/contracts', name:'contracts', dependencies:[]},
    {path:'apps/study', name:'study', dependencies:['contracts']},
    {path:'apps/control', name:'control', dependencies:[]},
  ];
  assert.deepEqual(selectScopes(['packages/contracts/src/data/a.ts'], workspaces).workspaces, ['packages/contracts','apps/study']);
  assert.deepEqual(selectScopes(['README.md'], workspaces).workspaces, []);
  assert.equal(selectScopes(['migrations/text/0001.sql'], workspaces).contract, true);
});
test('PR checks are read only and privileged workflows are manual and actor guarded', () => {
  const checks = readFileSync('.github/workflows/checks.yml','utf8');
  assert.match(checks,/pull_request:/);
  assert.match(checks,/contents: read/);
  assert.doesNotMatch(checks,/secrets\.|pull_request_target|environment:|contents: write/);
  for (const name of ['provision','deploy','prepare','backup']) {
    const yaml = readFileSync('.github/workflows/' + name + '.yml','utf8');
    assert.match(yaml,/workflow_dispatch:/);
    assert.match(yaml,/github\.actor.*github\.triggering_actor/);
    assert.match(yaml,/refs\/heads\/main/);
    assert.match(yaml,/queue: max/);
    assert.doesNotMatch(yaml,/pull_request:|push:|contents: write|cancel-in-progress/);
  }
});

test('scope selection includes only changed Terraform root or database', () => {
  const scopes = selectScopes(['infra/terraform/instance/main.tf', 'migrations/control/0001.sql'], []);
  assert.deepEqual(scopes.terraform, ['instance']);
  assert.deepEqual(scopes.migrations, ['control']);
  assert.equal(scopes.contract, false);
});
