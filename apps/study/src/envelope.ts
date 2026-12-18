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

function grow(node: Parent | undefined, delta: number) {
  for (let n = node; n; n = n.parent) n.size += delta;
}

const FIELD_ORDER = [
  'src',
  'units',
  'view',
  'keys',
  'sources',
  'ref',
  'key',
  'passages',
  'entries',
  'links',
  'hits',
  'none',
  'missing',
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
  readonly root = new Obj();
  private journal: (() => void)[] = [];
  private named = new Map<string, Parent>();
  /** Evidence items placed whole or as slices. */
  items = 0;

  mark() {
    return this.journal.length;
  }
  rollback(mark: number) {
    while (this.journal.length > mark) this.journal.pop()!();
  }
  get size() {
    return this.root.size;
  }

  push(arr: Arr, node: Node) {
    const delta = node.size + (arr.items.length ? 1 : 0);
    arr.items.push(node);
    node.parent = arr;
    grow(arr, delta);
    this.journal.push(() => {
      arr.items.pop();
      grow(arr, -delta);
    });
  }

  /** Set a new field; an existing field is kept. */
  put(obj: Obj, key: string, node: Node) {
    if (obj.fields.has(key)) return;
    const delta =
      utf8(JSON.stringify(key)) + 1 + node.size + (obj.fields.size ? 1 : 0);
    obj.fields.set(key, node);
    node.parent = obj;
    grow(obj, delta);
    this.journal.push(() => {
      obj.fields.delete(key);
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
  if (
    !c.a ||
    typeof c.a !== 'object' ||
    Array.isArray(c.a) ||
    (c.k !== undefined &&
      (!Array.isArray(c.k) ||
        !c.k.every(x => typeof x === 'string' || Number.isSafeInteger(x))))
  )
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
}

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

/** Where a continued sliced item resumes: the offset of its next slice and that slice's number. */
export interface SliceAt {
  from: number;
  index: number;
}

interface Respond {
  call: Call;
  draft: Draft;
  reserve: (key: Key) => number;
}

/**
 * Place the slice of `content` starting at `at`. The first slice fills the
 * space this response leaves after what the item introduces; every later cut
 * follows from the previous one alone, so a continuation slices identically.
 */
function placeSlice(
  r: Respond,
  item: Item,
  content: string,
  at: SliceAt,
  window: Window,
) {
  const {MAX_RESULT_BYTES, MIN_SLICE_BYTES} = r.call.bounds;
  const space = (draft: Draft, intro: boolean) => {
    const mark = draft.mark();
    item.place(draft, new Leaf(SLICE_PLACEHOLDER), intro);
    const left = MAX_RESULT_BYTES - draft.size - r.reserve(item.key);
    draft.rollback(mark);
    return Math.max(left, MIN_SLICE_BYTES);
  };
  const scratch = new Draft();
  window.start(scratch, false);
  const rest = space(scratch, false);
  const first = at.from === 0;
  if (at.from < 0 || at.from >= content.length || first !== (at.index === 1))
    throw new StudyError('changed', 'the cursor no longer fits the evidence', {
      stage: 'cursor',
      reason: 'slice boundary',
    });
  const end = sliceEnd(
    content,
    at.from,
    first ? space(r.draft, true) : rest,
    MIN_SLICE_BYTES,
  );
  let count = at.index;
  for (let cut = end; cut < content.length; count++)
    cut = sliceEnd(content, cut, rest, MIN_SLICE_BYTES);
  item.place(
    r.draft,
    json({slice: [at.index, count], t: content.slice(at.from, end)}),
    first,
  );
  return end;
}

/**
 * Fill one response from the window's items: each whole while it fits, an
 * oversized item in slices, and `next` where the response or a bound ends.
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
  const cursor = (next: Cursor['k'], start = w) =>
    encodeCursor({
      v: CURSOR_VERSION,
      t: tool,
      a: args,
      w: start,
      ...(next ? {k: next} : {}),
    });
  const reserve = (key: Key) =>
    utf8(`,"next":""`) + cursor([...key, 9_999_999, 99_999]).length + 64;
  const draft = new Draft();
  const r: Respond = {call, draft, reserve};
  window.start(draft, k === undefined);
  let pending = sliceAt;
  for await (const item of window.items) {
    const content = await item.load();
    if (content === null) return finish(draft, cursor(item.key));
    // A slice resumes only its own item; when that item is gone the next one starts whole.
    if (pending && k && compareKeys(item.key, k) !== 0) pending = undefined;
    if (!pending) {
      const mark = draft.mark();
      item.place(draft, new Leaf(content), true);
      if (draft.size + reserve(item.key) <= call.bounds.MAX_RESULT_BYTES) {
        draft.items++;
        continue;
      }
      draft.rollback(mark);
      if (draft.items) return finish(draft, cursor(item.key));
    }
    const at = pending ?? {from: 0, index: 1};
    const end = placeSlice(r, item, content, at, window);
    draft.items++;
    if (end < content.length)
      return finish(draft, cursor([...item.key, end, at.index + 1]));
    // The last slice ends its response; the next item starts the following one.
    const following = await nextKey(window.items);
    if (following) return finish(draft, cursor(following));
    break;
  }
  return finish(
    draft,
    window.following === undefined
      ? undefined
      : cursor(undefined, window.following),
  );
}

async function nextKey(items: AsyncIterable<Item>): Promise<Key | undefined> {
  for await (const item of items) return item.key;
  return undefined;
}

function finish(draft: Draft, next: string | undefined): Reply {
  if (next) draft.put(draft.root, 'next', json(next));
  return {body: serialize(draft.root, true), next: next !== undefined};
}
