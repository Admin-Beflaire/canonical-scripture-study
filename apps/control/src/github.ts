/**
 * Control's GitHub calls as its App (Control MCP and Task Execution §2.5):
 * installation token, dispatch of prepare.yml, run read and run cancel.
 */
import {importPKCS8, SignJWT} from 'jose';

const API = 'https://api.github.com';
const API_VERSION = '2026-03-10';

export interface GitHubSettings {
  GITHUB_REPOSITORY?: string;
  GITHUB_APP_ID?: string;
  GITHUB_APP_INSTALLATION_ID?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
}

/** A DER length: short form below 128, otherwise the long form. */
function derLength(n: number): number[] {
  if (n < 0x80) return [n];
  const bytes: number[] = [];
  for (let rest = n; rest > 0; rest >>= 8) bytes.unshift(rest & 0xff);
  return [0x80 | bytes.length, ...bytes];
}

const der = (tag: number, body: number[]) => [
  tag,
  ...derLength(body.length),
  ...body,
];

/** INTEGER 0, then the AlgorithmIdentifier of rsaEncryption with NULL parameters. */
const RSA_PREFIX = [
  0x02, 0x01, 0x00, 0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d,
  0x01, 0x01, 0x01, 0x05, 0x00,
];
/** One PEM block: its label and base64 body. */
const PEM = /-{5}BEGIN ([A-Z0-9 ]+)-{5}([\s\S]*?)-{5}END \1-{5}/;
const PKCS1_LABEL = 'RSA PRIVATE KEY';
const PKCS8_LABEL = 'PRIVATE KEY';

const armor = (label: string, bytes: number[]) => {
  const lines = btoa(String.fromCharCode(...bytes)).match(/.{1,64}/g)!;
  return `${'-'.repeat(5)}BEGIN ${label}${'-'.repeat(5)}\n${lines.join('\n')}\n${'-'.repeat(5)}END ${label}${'-'.repeat(5)}\n`;
};

/**
 * The key as PKCS #8 PEM (GitHub §2.8): a PKCS #1 key, as GitHub issues it, is
 * wrapped in a PrivateKeyInfo; any other text is returned unchanged.
 */
export function pkcs8(pem: string): string {
  const match = PEM.exec(pem);
  if (match?.[1] !== PKCS1_LABEL) return pem;
  const rsa = [...atob(match[2].replace(/\s+/g, ''))].map(c => c.charCodeAt(0));
  return armor(PKCS8_LABEL, der(0x30, [...RSA_PREFIX, ...der(0x04, rsa)]));
}

/** A failure with a safe reason and the provider's HTTP status, if any. */
export class GitHubError extends Error {
  readonly code: 'configuration' | 'provider';
  readonly status?: number;

  constructor(
    code: 'configuration' | 'provider',
    message: string,
    status?: number,
  ) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export interface Run {
  id: number;
  url: string;
  status: string;
  conclusion: string | null;
  attempt: number;
}

export type DispatchOutcome =
  | {outcome: 'ok'; runId: number}
  | {outcome: 'refused'; status: number}
  | {outcome: 'unknown'; status?: number};

type Fetch = typeof fetch;

// Installation tokens are cached in the isolate until five minutes before expiry.
let cached: {key: string; token: string; renew: number} | undefined;

export function clearTokenCache() {
  cached = undefined;
}

export class GitHub {
  private readonly repository: string;
  private readonly appId: string;
  private readonly installation: string;
  private readonly privateKey: string;

  private readonly fetcher: Fetch;
  private readonly now: () => number;

  constructor(
    settings: GitHubSettings,
    // The global fetch, called unbound: Workers refuse it as a method of another object.
    fetcher: Fetch = (input, init) => fetch(input, init),
    now: () => number = Date.now,
  ) {
    this.fetcher = fetcher;
    this.now = now;
    const {GITHUB_REPOSITORY, GITHUB_APP_ID, GITHUB_APP_INSTALLATION_ID} =
      settings;
    if (
      !/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(GITHUB_REPOSITORY ?? '') ||
      !/^\d+$/.test(GITHUB_APP_ID ?? '') ||
      !/^\d+$/.test(GITHUB_APP_INSTALLATION_ID ?? '')
    )
      throw new GitHubError('configuration', 'GitHub App variables missing');
    if (!settings.GITHUB_APP_PRIVATE_KEY)
      throw new GitHubError('configuration', 'GitHub App key not entered');
    this.repository = GITHUB_REPOSITORY!;
    this.appId = GITHUB_APP_ID!;
    this.installation = GITHUB_APP_INSTALLATION_ID!;
    this.privateKey = settings.GITHUB_APP_PRIVATE_KEY;
  }

  /** An installation token; a key or App that GitHub refuses is a configuration error. */
  async token(): Promise<string> {
    const key = `${this.appId}/${this.installation}`;
    if (cached?.key === key && this.now() < cached.renew) return cached.token;
    let jwt: string;
    try {
      const signing = await importPKCS8(pkcs8(this.privateKey), 'RS256');
      const seconds = Math.floor(this.now() / 1000);
      jwt = await new SignJWT({})
        .setProtectedHeader({alg: 'RS256'})
        .setIssuer(this.appId)
        .setIssuedAt(seconds - 60)
        .setExpirationTime(seconds + 540)
        .sign(signing);
    } catch {
      throw new GitHubError(
        'configuration',
        'GitHub App key is neither PKCS #1 nor PKCS #8 PEM',
      );
    }
    const response = await this.call(
      'POST',
      `/app/installations/${this.installation}/access_tokens`,
      jwt,
    );
    if ([401, 403, 404].includes(response.status))
      throw new GitHubError(
        'configuration',
        'GitHub refused the App credentials',
        response.status,
      );
    if (response.status !== 201)
      throw new GitHubError(
        'provider',
        'installation token request failed',
        response.status,
      );
    const body = (await response.json()) as {token: string; expires_at: string};
    cached = {
      key,
      token: body.token,
      renew: Date.parse(body.expires_at) - 5 * 60 * 1000,
    };
    return body.token;
  }

  /** Dispatch prepare.yml once; never repeated by the caller. */
  async dispatch(instance: string, task: string): Promise<DispatchOutcome> {
    const token = await this.token();
    let response: Response;
    try {
      response = await this.call(
        'POST',
        `/repos/${this.repository}/actions/workflows/prepare.yml/dispatches`,
        token,
        {ref: 'main', inputs: {instance, task_id: task}},
      );
    } catch {
      return {outcome: 'unknown'};
    }
    const {status} = response;
    if (status >= 400 && status < 500) return {outcome: 'refused', status};
    if (status !== 200) return {outcome: 'unknown', status};
    const body = (await response.json().catch(() => null)) as {
      workflow_run_id?: unknown;
    } | null;
    const runId = body?.workflow_run_id;
    return Number.isSafeInteger(runId) && (runId as number) > 0
      ? {outcome: 'ok', runId: runId as number}
      : {outcome: 'unknown', status};
  }

  async run(runId: number): Promise<Run> {
    const response = await this.call(
      'GET',
      `/repos/${this.repository}/actions/runs/${runId}`,
      await this.token(),
    );
    if (response.status !== 200)
      throw new GitHubError('provider', 'run read failed', response.status);
    const run = (await response.json()) as {
      status: string;
      conclusion: string | null;
      run_attempt: number;
      html_url: string;
    };
    return {
      id: runId,
      url: run.html_url,
      status: run.status,
      conclusion: run.conclusion,
      attempt: run.run_attempt,
    };
  }

  /** Request cancellation of a run; returns GitHub's status (202 when accepted). */
  async cancel(runId: number): Promise<number> {
    const response = await this.call(
      'POST',
      `/repos/${this.repository}/actions/runs/${runId}/cancel`,
      await this.token(),
    );
    return response.status;
  }

  private call(method: string, path: string, bearer: string, body?: object) {
    return this.fetcher(API + path, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${bearer}`,
        'User-Agent': 'css-control',
        'X-GitHub-Api-Version': API_VERSION,
        ...(body ? {'Content-Type': 'application/json'} : {}),
      },
      ...(body ? {body: JSON.stringify(body)} : {}),
    });
  }
}
