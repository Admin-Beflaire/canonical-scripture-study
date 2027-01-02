/**
 * The result envelope, responses, slices and cursors (Study MCP §2.3, §2.11).
 * A response is built as a tree whose UTF-8 size is tracked exactly, so each
 * item is added with what it introduces, or the response ends before it.
 */
import {CURSOR_VERSION} from './config.ts';
import {invalid, StudyError, type Call} from './context.ts';

export function utf8(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

type Parent = Arr | Obj;

/** JSON text placed unchanged: a stored record line or a serialized value. */
export class Leaf {
  readonly json: string;
  readonly size: number;
  parent?: Parent;
  constructor(json: string) {
    this.json = json;
    this.size = utf8(json);
  }
}
export class Arr {
  size = 2;
  parent?: Parent;
  readonly items: Node[] = [];
}
export class Obj {
  size = 2;
  parent?: Parent;
  readonly fields = new Map<string, Node>();
}
export type Node = Leaf | Arr | Obj;

export const json = (value: unknown) => new Leaf(JSON.stringify(value));

/** A value this response does not carry: put and push ignore it. */
export const SKIP = new Leaf('null');

function grow(node: Parent | undefined, delta: number) {
  for (let n = node; n; n = n.parent) n.size += delta;
}

const FIELD_ORDER = [
  'contents',
  'rules',
  'src',
  'text',
  'sections',
  'clauses',
  'aligned',
  'differences',
  'quotes',
  'quoted',
  'allusions',
  'forms',
  'words',
  'repeated',
  'names',
  'things',
  'units',
  'view',
  'keys',
  'sources',
  'ref',
  'key',
  'passages',
  'entries',
  'family',
  'uses',
  'wording',
  'parallels',
  'echoes',
  'crossrefs',
  'beside',
  'links',
  'hits',
  'none',
  'missing',
  'then',
  'code',
  'next',
];
const rank = (key: string) => {
  const i = FIELD_ORDER.indexOf(key);
  return i < 0 ? FIELD_ORDER.length : i;
};

export function serialize(node: Node, root = false): string {
  if (node instanceof Leaf) return node.json;
  if (node instanceof Arr)
    return `[${node.items.map(item => serialize(item)).join(',')}]`;
  const fields = [...node.fields];
  if (root) fields.sort(([a], [b]) => rank(a) - rank(b));
  return `{${fields
    .map(([key, value]) => `${JSON.stringify(key)}:${serialize(value)}`)
    .join(',')}}`;
}

/** One response under construction; every change can be rolled back to a mark. */
export class Draft {
  readonly root: Obj;
  private journal: (() => void)[] = [];
  private named = new Map<string, Parent>();
  /** Evidence items placed whole or as slices. */
  items = 0;

  /** Sources introduced without their credit and citation. */
  readonly known: ReadonlySet<string>;

  constructor(root = new Obj(), known: ReadonlySet<string> = new Set()) {
    this.root = root;
    this.known = known;
  }

  mark() {
    return this.journal.length;
  }
  rollback(mark: number) {
    while (this.journal.length > mark) this.journal.pop()!();
  }
  get size() {
    return this.root.size;
  }

  /**
   * While an item is delivered in parts, what this response carries of each
   * value the item introduces, in the order it introduces them: the value,
   * a slice of it, or SKIP.
   */
  parts?: (node: Node) => Node;

  /**
   * Put a value the item introduces (a citation, header, unit entry or key
   * batch); a parent given as a function is created only when a value is put.
   */
  introduce(obj: Obj | (() => Obj), key: string, node: Node) {
    const value = this.parts ? this.parts(node) : node;
    if (value !== SKIP)
      this.put(typeof obj === 'function' ? obj() : obj, key, value);
  }

  /** Push a value the item introduces. */
  introducePush(arr: Arr, node: Node) {
    this.push(arr, this.parts ? this.parts(node) : node);
  }

  push(arr: Arr, node: Node) {
    if (node === SKIP) return;
    const delta = node.size + (arr.items.length ? 1 : 0);
    arr.items.push(node);
    node.parent = arr;
    grow(arr, delta);
    this.journal.push(() => {
      arr.items.pop();
      node.parent = undefined;
      grow(arr, -delta);
    });
  }

  /** Set a new field; an existing field is kept. */
  put(obj: Obj, key: string, node: Node) {
    if (node === SKIP || obj.fields.has(key)) return;
    const delta =
      utf8(JSON.stringify(key)) + 1 + node.size + (obj.fields.size ? 1 : 0);
    obj.fields.set(key, node);
    node.parent = obj;
    grow(obj, delta);
    this.journal.push(() => {
      obj.fields.delete(key);
      node.parent = undefined;
      grow(obj, -delta);
    });
  }

  has(name: string) {
    return this.named.has(name);
  }

  /** A named container, created on first use by `make`. */
  container<T extends Parent>(name: string, make: () => T): T {
    const existing = this.named.get(name);
    if (existing) return existing as T;
    const created = make();
    this.named.set(name, created);
    this.journal.push(() => this.named.delete(name));
    return created;
  }

  /** The root field `key` as an array or object, created when first used. */
  field<T extends Parent>(key: string, make: () => T): T {
    return this.container(`root:${key}`, () => {
      const node = make();
      this.put(this.root, key, node);
      return node;
    });
  }
}

/** Root fields every part of a response shares. */
const COMMON = ['src', 'rules'];

/**
 * A part of a response with its own root and names, written through the whole
 * response's draft, so that its size, journal and slices count there.
 */
export class Scope extends Draft {
  private readonly whole: Draft;
  private readonly prefix: string;

  constructor(whole: Draft, prefix: string, root: Obj) {
    super(root, whole.known);
    this.whole = whole;
    this.prefix = prefix;
  }
  override introduce(obj: Obj | (() => Obj), key: string, node: Node) {
    this.whole.introduce(obj, key, node);
  }
  override introducePush(arr: Arr, node: Node) {
    this.whole.introducePush(arr, node);
  }
  override push(arr: Arr, node: Node) {
    this.whole.push(arr, node);
  }
  override put(obj: Obj, key: string, node: Node) {
    this.whole.put(obj, key, node);
  }
  override has(name: string) {
    return this.whole.has(this.prefix + name);
  }
  override container<T extends Parent>(name: string, make: () => T): T {
    return this.whole.container(this.prefix + name, make);
  }
  override field<T extends Parent>(key: string, make: () => T): T {
    return COMMON.includes(key)
      ? this.whole.field(key, make)
      : super.field(key, make);
  }
}

export type Key = (string | number)[];

/** Compare order keys element by element; `compare` orders string elements. */
export function compareKeys(
  a: readonly (string | number)[],
  b: readonly (string | number)[],
  compare: (x: string, y: string) => number = (x, y) =>
    x < y ? -1 : x > y ? 1 : 0,
): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    const d =
      typeof x === 'number' && typeof y === 'number'
        ? x - y
        : compare(String(x), String(y));
    if (d) return Math.sign(d);
  }
  return a.length - b.length;
}

export interface Cursor {
  v: number;
  t: string;
  a: Record<string, unknown>;
  w: unknown;
  k?: Key;
  /** Where the item at `k` resumes: part, offset and slice number. */
  s?: number[];
}

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export const encodeCursor = (cursor: Cursor) =>
  base64url(new TextEncoder().encode(JSON.stringify(cursor)));

const isArguments = (a: unknown) =>
  !!a && typeof a === 'object' && !Array.isArray(a);
const isPoint = (k: unknown) =>
  k === undefined ||
  (Array.isArray(k) &&
    k.every(x => typeof x === 'string' || Number.isSafeInteger(x)));
const isSlice = ({k, s}: Partial<Cursor>) =>
  s === undefined ||
  (!!k &&
    Array.isArray(s) &&
    s.length === 3 &&
    s.every(n => Number.isSafeInteger(n) && n >= 0) &&
    s[2] > 0);

/** Decode a cursor's form; the tool validates `a`, `w` and `k`. */
export function decodeCursor(
  text: string,
  tool: string,
  maxBytes: number,
): Cursor {
  if (text.length > maxBytes || !/^[A-Za-z0-9_-]+$/.test(text))
    throw invalid('cursor: not a cursor of this service, or too long');
  let value: unknown;
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    value = JSON.parse(
      new TextDecoder('utf-8', {fatal: true}).decode(
        Uint8Array.from(binary, c => c.charCodeAt(0)),
      ),
    );
  } catch {
    throw invalid('cursor: not a cursor of this service');
  }
  const c = value as Partial<Cursor> | null;
  if (!c || typeof c !== 'object' || typeof c.v !== 'number')
    throw invalid('cursor: not a cursor of this service');
  if (c.v !== CURSOR_VERSION)
    throw new StudyError(
      'changed',
      'the cursor belongs to an earlier version; repeat the original request without cursor',
      {stage: 'cursor', reason: 'cursor version'},
    );
  if (c.t !== tool)
    throw invalid(`cursor: a cursor of ${String(c.t)}, not of ${tool}`);
  if (!isPoint(c.k) || !isSlice(c) || !isArguments(c.a))
    throw invalid('cursor: malformed');
  return c as Cursor;
}

/** An item of a window, in the tool's total order. */
export interface Item {
  key: Key;
  /** The item's serialized JSON after any text view, or null when a read bound stops the call here. */
  load(): Promise<string | null>;
  /** Attach the item's node and, when `intro`, what it introduces. */
  place(draft: Draft, node: Node, intro: boolean): void;
}

export interface Window {
  /** The tool's fixed fields and, in the window's first response, its absence reports. */
  start(draft: Draft, first: boolean): void;
  /** Items from the resume point, in order. */
  items: AsyncIterable<Item>;
  /** Window start of the following window, if there is one. */
  following?: unknown;
  /** The window start that cursors inside this window carry, when it differs from the call's. */
  at?: unknown;
  /** Where the window continues when this call's items end before it does. */
  rest?: Key;
  /** The window gives wording or passages without their context. */
  leads?: boolean;
  /** Fields a response ends with. */
  tail?: Tail;
}

export interface Tail {
  /** The most bytes the fields can take. */
  size: number;
  /** The fields, by whether more follows. */
  fields(more: boolean): Record<string, string>;
}

/** A tail that chooses one of the given texts for a field. */
export const tailOf = (
  field: string,
  texts: readonly string[],
  choose: (more: boolean) => string | undefined,
): Tail => ({
  size: Math.max(...texts.map(t => utf8(JSON.stringify({[field]: t})))),
  fields: more => {
    const text = choose(more);
    return text === undefined ? {} : {[field]: text};
  },
});

const SLICE_PLACEHOLDER = '{"slice":[99999,99999],"t":""}';

function escapedCost(text: string, i: number): [units: number, bytes: number] {
  const c = text.charCodeAt(i);
  if (c === 0x22 || c === 0x5c) return [1, 2];
  if (c < 0x20) return [1, 6];
  if (c < 0x80) return [1, 1];
  if (c < 0x800) return [1, 2];
  if (c >= 0xd800 && c <= 0xdbff) return [2, 4];
  return [1, 3];
}

/** Whether position `i` of serialized JSON lies inside an escape sequence. */
function insideEscape(text: string, i: number): boolean {
  const escaped = (at: number) => {
    let backslashes = 0;
    for (let j = at - 1; j >= 0 && text[j] === '\\'; j--) backslashes++;
    return backslashes % 2 === 1;
  };
  if (escaped(i)) return true;
  for (let back = 1; back <= 4; back++) {
    const u = i - back;
    if (u >= 1 && text[u] === 'u' && escaped(u)) return true;
  }
  return false;
}

/**
 * The end of the slice of `text` starting at `start`: the last readable
 * boundary whose escaped size fits `cap`, the slice at least `min` bytes.
 */
export function sliceEnd(
  text: string,
  start: number,
  cap: number,
  min: number,
): number {
  let end = start;
  let size = 0;
  let floor = text.length;
  let raw = 0;
  while (end < text.length) {
    const [units, bytes] = escapedCost(text, end);
    if (size + bytes > cap) break;
    size += bytes;
    raw += utf8(text.slice(end, end + units));
    end += units;
    if (raw >= min && floor === text.length) floor = end;
  }
  if (end >= text.length) return text.length;
  const window = text.slice(0, end);
  const after = (pattern: RegExp) => {
    let best = -1;
    for (const match of window.slice(floor).matchAll(pattern)) {
      const at = floor + match.index + match[0].length;
      if (!insideEscape(text, at)) best = at;
    }
    return best;
  };
  for (const pattern of [/\\n\\n/g, /\\n/g, /[.!?] /g, /[,\]}]/g]) {
    const at = after(pattern);
    if (at > start) return at;
  }
  let at = end;
  while (at > start + 1 && insideEscape(text, at)) at--;
  return at;
}

export interface Reply {
  body: string;
  next: boolean;
}

/**
 * Where an item delivered in parts resumes: the part (each value the item
 * introduces, in order, then its record), the offset of the part's next slice
 * and that slice's number.
 */
export interface SliceAt {
  part: number;
  from: number;
  index: number;
}

interface Respond {
  call: Call;
  draft: Draft;
  reserve: (key: Key) => number;
  window: Window;
}

const unfit = (reason: string) =>
  new StudyError('changed', 'the cursor no longer fits the evidence', {
    stage: 'cursor',
    reason,
  });

/** The serialized parts of an item: what it introduces, in order, then its record. */
function partsOf(draft: Draft, item: Item, content: string): string[] {
  const parts: string[] = [];
  const mark = draft.mark();
  draft.parts = node => {
    parts.push(serialize(node));
    return node;
  };
  item.place(draft, SKIP, true);
  draft.parts = undefined;
  draft.rollback(mark);
  return [...parts, content];
}

/** Place the item with `chosen` parts only (the others SKIP). */
function placeParts(
  draft: Draft,
  item: Item,
  chosen: Map<number, Node>,
  last: number,
) {
  let n = 0;
  draft.parts = () => chosen.get(n++) ?? SKIP;
  item.place(draft, chosen.get(last) ?? SKIP, true);
  draft.parts = undefined;
}

/** The bytes left for a slice of part `j` after `chosen` in `draft`. */
function room(
  r: Respond,
  draft: Draft,
  item: Item,
  chosen: Map<number, Node>,
  j: number,
  last: number,
) {
  const mark = draft.mark();
  placeParts(
    draft,
    item,
    new Map([...chosen, [j, new Leaf(SLICE_PLACEHOLDER)]]),
    last,
  );
  const left =
    r.call.bounds.MAX_RESULT_BYTES - draft.size - r.reserve(item.key);
  draft.rollback(mark);
  return left;
}

/** Whether `chosen` fits the response. */
function fits(r: Respond, item: Item, chosen: Map<number, Node>, last: number) {
  const mark = r.draft.mark();
  placeParts(r.draft, item, chosen, last);
  const ok =
    r.draft.size + r.reserve(item.key) <= r.call.bounds.MAX_RESULT_BYTES;
  r.draft.rollback(mark);
  return ok;
}

/**
 * Deliver an item that does not fit whole in parts, from `at`: each part whole
 * while it fits, a larger one in slices. A part's first slice fills the space
 * this response leaves; every later cut follows from a response holding only
 * that part, so a continuation cuts identically. Returns where the next
 * response resumes, or undefined when the item is complete.
 */
function checkResume(texts: string[], at: SliceAt) {
  if (
    at.part >= texts.length ||
    at.from < 0 ||
    at.from >= texts[at.part].length ||
    (at.from === 0) !== (at.index === 1)
  )
    throw unfit('slice boundary');
}

/** The cut and slice count of `text` from `from`: the first slice fills `left`, each later one `rest`. */
function cut(
  r: Respond,
  text: string,
  from: number,
  left: number,
  rest: number,
) {
  const {MIN_SLICE_BYTES} = r.call.bounds;
  if (left < 1 || rest < 1)
    throw new StudyError(
      'internal',
      'the response bound leaves no room for evidence',
      {stage: 'respond', reason: 'response bound'},
    );
  const end = sliceEnd(text, from, left, Math.min(MIN_SLICE_BYTES, left));
  let count = 0;
  for (let at = end; at < text.length; count++)
    at = sliceEnd(text, at, rest, Math.min(MIN_SLICE_BYTES, rest));
  return {end, later: count};
}

function deliverParts(
  r: Respond,
  item: Item,
  content: string,
  at: SliceAt,
): SliceAt | undefined {
  const texts = partsOf(r.draft, item, content);
  const last = texts.length - 1;
  checkResume(texts, at);
  const fresh = new Draft(undefined, r.call.known);
  r.window.start(fresh, false);
  const chosen = new Map<number, Node>();
  for (let j = at.part; j <= last; j++) {
    const text = texts[j];
    const from = j === at.part ? at.from : 0;
    const index = j === at.part ? at.index : 1;
    const whole = new Map([...chosen, [j, new Leaf(text)]]);
    if (from === 0 && fits(r, item, whole, last)) {
      chosen.set(j, new Leaf(text));
      continue;
    }
    const left = room(r, r.draft, item, chosen, j, last);
    if (chosen.size && left < r.call.bounds.MIN_SLICE_BYTES) {
      placeParts(r.draft, item, chosen, last);
      return {part: j, from, index};
    }
    const rest = room(r, fresh, item, new Map(), j, last);
    const {end, later} = cut(r, text, from, left, rest);
    chosen.set(
      j,
      json({slice: [index, index + later], t: text.slice(from, end)}),
    );
    if (end < text.length) {
      placeParts(r.draft, item, chosen, last);
      return {part: j, from: end, index: index + 1};
    }
  }
  placeParts(r.draft, item, chosen, last);
  return undefined;
}

/**
 * Fill one response from the window's items: each whole while it fits, one
 * that does not in parts and slices, and `next` where the response or a bound ends.
 */
export async function respond(
  call: Call,
  tool: string,
  args: Record<string, unknown>,
  w: unknown,
  k: Key | undefined,
  sliceAt: SliceAt | undefined,
  window: Window,
): Promise<Reply> {
  const cursor = (next: Cursor['k'], at?: SliceAt, start = window.at ?? w) =>
    encodeCursor({
      v: CURSOR_VERSION,
      t: tool,
      a: args,
      w: start,
      ...(next ? {k: next} : {}),
      ...(at ? {s: [at.part, at.from, at.index]} : {}),
    });
  const widest = {part: 99_999, from: 9_999_999, index: 99_999};
  const reserve = (key: Key) =>
    utf8(`,"next":""`) +
    cursor(key, widest).length +
    (window.tail?.size ?? 0) +
    64;
  const draft = new Draft(undefined, call.known);
  const r: Respond = {call, draft, reserve, window};
  const done = (next: string | undefined) => {
    const fields = window.tail?.fields(next !== undefined) ?? {};
    for (const [key, value] of Object.entries(fields))
      draft.put(draft.root, key, json(value));
    return finish(call, draft, next);
  };
  window.start(draft, k === undefined);
  let pending = sliceAt;
  for await (const item of window.items) {
    const content = await item.load();
    if (content === null) return done(cursor(item.key));
    // A part resumes only its own item; when that item is gone the next one starts whole.
    if (pending && k && compareKeys(item.key, k) !== 0) pending = undefined;
    if (!pending) {
      const mark = draft.mark();
      item.place(draft, new Leaf(content), true);
      if (draft.size + reserve(item.key) <= call.bounds.MAX_RESULT_BYTES) {
        draft.items++;
        continue;
      }
      draft.rollback(mark);
      if (draft.items) return done(cursor(item.key));
    }
    const resume = deliverParts(
      r,
      item,
      content,
      pending ?? {part: 0, from: 0, index: 1},
    );
    draft.items++;
    if (resume) return done(cursor(item.key, resume));
    // An item delivered in parts ends its response; the next item starts the following one.
    const following = await nextKey(window.items);
    if (following) return done(cursor(following));
    break;
  }
  if (window.rest) return done(cursor(window.rest));
  return done(
    window.following === undefined
      ? undefined
      : cursor(undefined, undefined, window.following),
  );
}

async function nextKey(items: AsyncIterable<Item>): Promise<Key | undefined> {
  for await (const item of items) return item.key;
  return undefined;
}

/** The response, refused rather than sent beyond MAX_RESULT_BYTES. */
function finish(call: Call, draft: Draft, next: string | undefined): Reply {
  if (next) draft.put(draft.root, 'next', json(next));
  const body = serialize(draft.root, true);
  if (utf8(body) > call.bounds.MAX_RESULT_BYTES)
    throw new StudyError('internal', 'the response exceeded its bound', {
      stage: 'respond',
      reason: 'response bound',
    });
  return {body, next: next !== undefined};
}
