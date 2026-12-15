import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPair, exportJWK, SignJWT, createLocalJWKSet} from 'jose';
import {verifyIdentity, permitsMethod} from '../src/index.ts';

test('verified assertions distinguish the owner, check identity and other audiences', async () => {
  const pair = await generateKeyPair('RS256');
  const keys = createLocalJWKSet({
    keys: [{...(await exportJWK(pair.publicKey)), kid: 'test', alg: 'RS256'}],
  });
  const settings = {
    ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com',
    ACCESS_AUD: 'study',
    CHECK_CLIENT_ID: 'test.access',
  };
  const identify = async (claims: Record<string, string>, aud = 'study') => {
    const jwt = await new SignJWT(claims)
      .setProtectedHeader({alg: 'RS256', kid: 'test'})
      .setIssuer('https://test.cloudflareaccess.com')
      .setAudience(aud)
      .setExpirationTime('5m')
      .sign(pair.privateKey);
    return verifyIdentity(
      new Request('https://study.example.invalid/mcp', {
        headers: {'Cf-Access-Jwt-Assertion': jwt},
      }),
      settings,
      keys,
    );
  };
  assert.equal(await identify({email: 'owner@example.invalid'}), 'owner');
  assert.equal(await identify({common_name: 'test.access'}), 'check');
  assert.equal(await identify({common_name: 'other.access'}), null);
  assert.equal(await identify({common_name: 'test.access'}, 'control'), null);
  assert.equal(
    await verifyIdentity(
      new Request('https://study.example.invalid/mcp'),
      settings,
      keys,
    ),
    null,
  );
  assert.equal(permitsMethod('check', 'tools/list'), true);
  assert.equal(permitsMethod('check', 'tools/call'), false);
  assert.equal(permitsMethod('owner', 'tools/call'), true);
});
