/** Run environment of `prepare.yml` (GitHub §2.9); identifiers are validated before use. */
const PATTERNS: Record<string, RegExp> = {
  INSTANCE: /^[a-z][a-z0-9]{1,11}$/,
  TASK_ID: /^[A-Za-z0-9-]{1,64}$/,
  GITHUB_RUN_ID: /^\d{1,20}$/,
  GITHUB_RUN_ATTEMPT: /^\d{1,6}$/,
  GITHUB_SHA: /^[0-9a-f]{40}$/,
};

export class EnvError extends Error {}

/** The named variables, each present and, where it has a pattern, matching it. */
export function required<K extends string>(
  names: readonly K[],
  env = process.env,
): Record<K, string> {
  const result = {} as Record<K, string>;
  for (const name of names) {
    const value = env[name];
    if (!value || (PATTERNS[name] && !PATTERNS[name].test(value)))
      throw new EnvError(`${name} is missing or invalid`);
    result[name] = value;
  }
  return result;
}
