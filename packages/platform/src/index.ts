import {createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey} from 'jose';

export interface AccessSettings {
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  CHECK_CLIENT_ID: string;
}

export type AccessIdentity = 'owner' | 'check';

let cachedDomain = '';
let cachedKeys: JWTVerifyGetKey | undefined;

/** Verify the Access assertion, never caller-supplied identity headers. */
export async function verifyIdentity(
  request: Request,
  settings: AccessSettings,
  keys?: JWTVerifyGetKey,
): Promise<AccessIdentity | null> {
  const assertion = request.headers.get('Cf-Access-Jwt-Assertion');
  const domain = settings.ACCESS_TEAM_DOMAIN;
  if (
    !assertion ||
    assertion.length > 16384 ||
    !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(domain) ||
    !settings.ACCESS_AUD ||
    !settings.CHECK_CLIENT_ID
  )
    return null;
  const issuer = `https://${domain}`;
  try {
    if (!keys && cachedDomain !== domain) {
      cachedKeys = createRemoteJWKSet(
        new URL(`${issuer}/cdn-cgi/access/certs`),
        {cooldownDuration: 0},
      );
      cachedDomain = domain;
    }
    const {payload} = await jwtVerify(assertion, (keys ?? cachedKeys)!, {
      issuer,
      audience: settings.ACCESS_AUD,
      algorithms: ['RS256'],
      requiredClaims: ['iss', 'aud', 'exp'],
    });
    if (typeof payload.email === 'string' && payload.email.includes('@'))
      return 'owner';
    if (
      payload.email === undefined &&
      payload.common_name === settings.CHECK_CLIENT_ID
    )
      return 'check';
  } catch {
    // Authentication failures must not disclose assertions or provider details.
  }
  return null;
}

/** Check identities never invoke domain operations. */
export function permitsMethod(identity: AccessIdentity, method: string) {
  return (
    identity === 'owner' ||
    ['initialize', 'notifications/initialized', 'ping', 'tools/list'].includes(
      method,
    )
  );
}

export const FORBIDDEN_RPC = -32001;

export {guidanceCode} from './guidance-code.ts';
