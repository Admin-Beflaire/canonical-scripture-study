/** The App key forms Control accepts (GitHub §2.8): PKCS #1 as GitHub issues it, or PKCS #8. */
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import test from 'node:test';
import {GitHub, clearTokenCache, pkcs8} from '../src/github.ts';
import {control, settings} from './harness.ts';

const {privateKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
const pkcs1Pem = privateKey.export({type: 'pkcs1', format: 'pem'}).toString();
const pkcs8Pem = privateKey.export({type: 'pkcs8', format: 'pem'}).toString();

test('a PKCS #1 key is wrapped into the PKCS #8 of the same key; PKCS #8 is unchanged', () => {
  assert.notEqual(pkcs1Pem, pkcs8Pem, 'the two encodings differ');
  assert.equal(pkcs8(pkcs1Pem), pkcs8Pem);
  assert.equal(pkcs8(pkcs8Pem), pkcs8Pem);
  assert.equal(pkcs8('not a key'), 'not a key');
});

test('a task starts with the App key as GitHub issues it', async () => {
  const c = await control({key: pkcs1Pem});
  const started = await c.call('start_task', {note: 'n', steps: []});
  assert.equal(started.isError, false, JSON.stringify(started));
  assert.equal(c.github.dispatched.length, 1);
});

test('the default fetcher calls the global fetch unbound, as Workers require', async () => {
  const original = globalThis.fetch;
  let called = false;
  let bound = false;
  globalThis.fetch = function (this: unknown) {
    called = true;
    bound = this !== undefined && this !== globalThis;
    // Workers throw "Illegal invocation" when fetch is called on another object.
    if (bound) throw new TypeError('Illegal invocation');
    return Promise.resolve(Response.json({}, {status: 401}));
  } as typeof fetch;
  try {
    clearTokenCache();
    const github = new GitHub({...settings, GITHUB_APP_PRIVATE_KEY: pkcs1Pem});
    await assert.rejects(github.token(), {code: 'configuration'});
    assert.deepEqual([called, bound], [true, false]);
  } finally {
    globalThis.fetch = original;
  }
});
