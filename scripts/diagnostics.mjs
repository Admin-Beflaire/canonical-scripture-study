import {execFileSync} from 'node:child_process';

// Only locally authored descriptions and bounded machine codes reach public logs.
// Provider payloads, subprocess arguments and arbitrary stderr can contain secrets.
export class DiagnosticError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.details = details;
  }
}

export function httpFailure(operation, status, payload) {
  const providerCodes = Array.isArray(payload?.errors)
    ? payload.errors
        .map(e => e?.code)
        .filter(Number.isSafeInteger)
        .slice(0, 8)
    : [];
  const reason =
    status === 400
      ? 'invalid request'
      : status === 401
        ? 'authentication failed'
        : status === 403
          ? 'permission refused'
          : status === 404
            ? 'resource not found'
            : status === 408
              ? 'request timed out'
              : status === 409
                ? 'resource conflict'
                : status === 422
                  ? 'request validation failed'
                  : status === 429
                    ? 'rate limit'
                    : status >= 500
                      ? 'provider failure'
                      : 'provider rejected request';
  return new DiagnosticError(operation + ': ' + reason, {
    httpStatus: status,
    providerCodes,
  });
}

// Recognized technical reasons; the matched text itself is never printed.
const PROCESS_REASONS = [
  [
    /AccessDenied|Unauthorized|Forbidden|permission denied|not authorized/i,
    'authorization refused',
  ],
  [
    /InvalidAccessKeyId|SignatureDoesNotMatch|ExpiredToken|invalid credentials|invalid API token|authentication (?:failed|error)/i,
    'credentials rejected or expired',
  ],
  [
    /NoSuchBucket|NoSuchKey|resource not found|not found/i,
    'resource not found',
  ],
  [/TooManyRequests|Throttling|rate limit/i, 'rate limit'],
  [/timed? out|deadline exceeded|ETIMEDOUT/i, 'timeout'],
  [
    /ECONNRESET|ENOTFOUND|connection refused|network is unreachable/i,
    'network connection failed',
  ],
  [/Error acquiring the state lock/i, 'Terraform state lock unavailable'],
  [
    /Error loading state|Failed to get existing workspaces/i,
    'Terraform state read failed',
  ],
  [
    /Error saving state|Failed to persist state/i,
    'Terraform state persistence failed',
  ],
  [
    /Error installing provider|Failed to query available provider packages/i,
    'Terraform provider initialization failed',
  ],
  [
    /Invalid configuration|Invalid value for input variable|Unsupported argument/i,
    'configuration rejected',
  ],
  [
    /Error in function call|Invalid index|Invalid for_each argument/i,
    'Terraform expression evaluation failed',
  ],
  [
    /Error importing|Cannot import non-existent remote object/i,
    'Terraform adoption/import failed',
  ],
  [
    /Provider produced inconsistent result/i,
    'Terraform provider reported inconsistent resource state',
  ],
  [/no space left on device|ENOSPC/i, 'local storage exhausted'],
  [
    /Resource already exists|AlreadyExists|already been created/i,
    'resource already exists',
  ],
  [/checksum|digest mismatch/i, 'integrity verification failed'],
];

// Extract recognized technical reasons and codes, never arbitrary external text.
function processDetails(error) {
  const output = String(error.stderr ?? '') + '\n' + String(error.stdout ?? '');
  const reasons = PROCESS_REASONS.filter(([pattern]) =>
    pattern.test(output),
  ).map(([, reason]) => reason);
  const statuses = [
    ...new Set(
      [
        ...output.matchAll(
          /\b(?:HTTP(?: status)?|status(?: code)?|StatusCode)\s*[:=]?\s*([45]\d\d)\b/gi,
        ),
      ].map(m => Number(m[1])),
    ),
  ].slice(0, 8);
  const codes = [
    ...new Set(
      [
        ...output.matchAll(
          /\b(?:Cloudflare error code|error code|code)\s*[:=]\s*(\d{3,8})\b/gi,
        ),
      ].map(m => Number(m[1])),
    ),
  ].slice(0, 8);
  return {
    ...(Number.isInteger(error.status) ? {exitCode: error.status} : {}),
    ...(/^SIG[A-Z0-9]+$/.test(error.signal ?? '')
      ? {signal: error.signal}
      : {}),
    ...(/^(ENOENT|EACCES|EPERM|ETIMEDOUT|ENOBUFS|ECONNRESET|ENOSPC)$/.test(
      error.code ?? '',
    )
      ? {systemCode: error.code}
      : {}),
    ...(statuses.length ? {httpStatuses: statuses} : {}),
    ...(codes.length ? {providerCodes: codes} : {}),
    reason: reasons.length
      ? reasons.join('; ')
      : 'external process failed; precise reason unavailable in public output',
  };
}

export function runProcess(operation, command, args, options = {}) {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
      ...options,
    });
  } catch (error) {
    throw new DiagnosticError(operation + ' failed', processDetails(error));
  }
}

export function reportFailure(component, stage, error, outcome = 'failed') {
  const safe = error instanceof DiagnosticError;
  const systemCode = error?.cause?.code ?? error?.code;
  const details = safe
    ? error.details
    : {
        ...(/^(ENOENT|EACCES|EPERM|ETIMEDOUT|ENOBUFS|ECONNRESET|ENOSPC|ENOTFOUND|ECONNREFUSED|UND_ERR_CONNECT_TIMEOUT)$/.test(
          systemCode ?? '',
        )
          ? {systemCode}
          : {}),
        reason:
          error instanceof SyntaxError
            ? 'invalid JSON or configuration syntax'
            : 'unexpected failure; precise cause unavailable in public output',
      };
  console.error(
    JSON.stringify({
      component,
      stage,
      outcome,
      description: safe ? error.message : 'Unexpected error',
      ...details,
    }),
  );
  process.exitCode = 1;
}
