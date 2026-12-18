/**
 * Registered namespaces of identifiers `<ns>:<value>` (Source Records and R2
 * §2.2). A new namespace is appended here once, never per source.
 */
export const NAMESPACES = [
  'strong',
  'morph-heb',
  'morph-grk',
  'bdb',
  'lemma',
  'character',
  'note',
] as const;

export type Namespace = (typeof NAMESPACES)[number];

const NS = /^[a-z][a-z0-9-]{0,23}$/;

/** Split `<ns>:<value>`; the namespace must be registered and the value non-empty. */
export function parseIdentifier(id: string): {ns: Namespace; value: string} {
  const colon = id.indexOf(':');
  const ns = id.slice(0, colon);
  const value = id.slice(colon + 1);
  if (
    colon < 0 ||
    !NS.test(ns) ||
    !(NAMESPACES as readonly string[]).includes(ns) ||
    !value ||
    /\s/u.test(value)
  )
    throw new Error(`Invalid identifier: ${id}`);
  return {ns: ns as Namespace, value};
}
