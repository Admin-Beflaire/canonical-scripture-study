/** Field order of each record form: identifier first, then common fields. */
interface Shape {
  order: readonly string[];
  /** Fields that must be present, and fields that must hold a fixed value. */
  required?: readonly string[];
  fixed?: Record<string, unknown>;
  /** Fields that must be absent. */
  absent?: readonly string[];
  children?: Record<string, Shape>;
}

const note: Shape = {order: ['t', 'b', 'at', 'w', 'f', 'x', 'c', 'by']};
const enrichment: Shape = {order: ['by']};
const passage: Shape = {order: ['s', 'n']};
const word: Shape = {
  order: ['t', 'lem', 'l', 'm', 'g', 'w', 'v', 'a', 'rc', 'e'],
  children: {
    v: {order: ['w', 't', 'lem', 'l', 'm', 'n'], children: {n: note}},
    a: {order: ['lem', 'l', 'm', 'by']},
    e: enrichment,
  },
};

/** The forms of §2.5–2.7, by name. */
export const FORMS = {
  verse: {
    order: ['r', 'w', 'sup', 'wr', 'n', 'e'],
    required: ['r'],
    absent: ['k'],
    children: {w: word, wr: {order: ['w', 'r']}, n: note, e: enrichment},
  },
  heading: {
    order: ['r', 'k', 'b', 'lvl', 'n', 'by'],
    required: ['r'],
    fixed: {k: 'h'},
    children: {n: note},
  },
  trailing: {
    order: ['r', 'k', 'b', 'n', 'by'],
    required: ['r'],
    fixed: {k: 't'},
    children: {n: note},
  },
  article: {
    order: ['id', 'k', 'p', 'h', 'd', 'b', 'refs', 'n', 'by'],
    required: ['id'],
    children: {p: passage, refs: passage, n: note},
  },
  relation: {
    order: ['id', 'a', 'b', 't', 'dir', 'ev', 'n', 'by'],
    required: ['id', 'a', 'b'],
    children: {a: passage, b: passage, n: note},
  },
} as const satisfies Record<string, Shape>;

export type Form = keyof typeof FORMS;

function encode(value: unknown, shape?: Shape): string {
  if (value === null) throw new Error('A field without a value is omitted');
  if (Array.isArray(value))
    return `[${value.map(item => encode(item, shape)).join(',')}]`;
  if (typeof value !== 'object') return JSON.stringify(value);
  const object = value as Record<string, unknown>;
  const present = Object.keys(object).filter(key => object[key] !== undefined);
  const keys = [
    ...(shape?.order ?? []).filter(key => present.includes(key)),
    ...present.filter(key => !shape?.order.includes(key)),
  ];
  return `{${keys
    .map(
      key =>
        `${JSON.stringify(key)}:${encode(object[key], shape?.children?.[key])}`,
    )
    .join(',')}}`;
}

/** One record as one line: no whitespace, wording exactly as supplied. */
export function serializeRecord(form: Form, record: object): string {
  const shape: Shape = FORMS[form];
  const fields = record as Record<string, unknown>;
  for (const key of shape.required ?? [])
    if (fields[key] === undefined)
      throw new Error(`A ${form} record needs ${key}`);
  for (const [key, value] of Object.entries(shape.fixed ?? {}))
    if (fields[key] !== value)
      throw new Error(`A ${form} record has ${key} ${JSON.stringify(value)}`);
  for (const key of shape.absent ?? [])
    if (fields[key] !== undefined)
      throw new Error(`A ${form} record has no ${key}`);
  return encode(record, shape) + '\n';
}

const encoder = new TextEncoder();

/** An evidence object: its records, in order, as UTF-8 bytes. */
export function serializeObject(
  records: readonly {form: Form; record: object}[],
): Uint8Array {
  return encoder.encode(
    records.map(({form, record}) => serializeRecord(form, record)).join(''),
  );
}
