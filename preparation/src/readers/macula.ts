/**
 * Reader of the MACULA "lowfat" syntax trees: one element per sentence, with
 * its tree of word groups and words. Only what the outline of
 * `common/syntax.ts` needs is read; every other attribute is left behind here.
 */
import type {Element} from '../context.ts';
import {OpError} from '../errors.ts';
import {text} from '../common/keys.ts';
import {STEP_BOOKS} from './step-tagged.ts';

export interface SyntaxWord {
  /** Digits of the word identifier: book, chapter, verse, word and, in Hebrew, part of the word. */
  id: string;
  /** Verse label and supplied word number. */
  verse: string;
  no: string;
  /** Surface text; empty for an article that Hebrew writes only in the vowels. */
  t: string;
  /** Whether the next part belongs to the same written word. */
  joined: boolean;
  role: string;
  kind: string;
  /** `speaks`: I, we or you; `third`: he, she, it or they. Participles, nouns, relatives and "one another" have none. */
  person: 'speaks' | 'third' | '';
  marks: string[];
  /** Word identifiers of what a pronoun refers to, and of a verb's subject. */
  referents: string[];
  subjects: string[];
  /** Participants of a verb: label and word identifiers. */
  frame: [string, string[]][];
}

export interface WordGroup {
  role: string;
  kind: string;
  marks: string[];
  /** Whether the last part is an apposition, which Hebrew trees say here. */
  apposed: boolean;
  children: (WordGroup | SyntaxWord)[];
}

export interface Sentence extends Element {
  tree: WordGroup;
  words: SyntaxWord[];
}

type Attributes = Record<string, string>;

const TOKEN =
  /<\?[^>]*\?>|<(\/?)([A-Za-z]+)((?:\s+[\w:]+\s*=\s*"[^"]*")*)\s*(\/?)>|([^<]+)/gy;
const ATTRIBUTE = /([\w:]+)\s*=\s*"([^"]*)"/g;
const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};
const decode = (value: string) =>
  value.replace(/&(\w+);/g, (all, name: string) => ENTITIES[name] ?? all);

const REF = /^([1-3A-Z]{3}) (\d+):(\d+)!(\d+)$/;
const ROLE = /^(?:s|v|vc|o2?|io|p|pp|adv|aux)$/;
const FRAME = /(A[A0-9]+):((?:n?\d+[;\s]*|;)*)/g;

const fail = (at: string, detail: string) =>
  new OpError('spec', 'Syntax tree outside the declared layout', [
    {at, detail},
  ]);

const identifiers = (value = '') => value.match(/\d+/g) ?? [];

function frameOf(value = '', at: string): [string, string[]][] {
  if (value.replace(FRAME, '').trim()) throw fail(at, `frame ${value}`);
  return [...value.matchAll(FRAME)].flatMap(([, label, ids]) => {
    const list = identifiers(ids);
    return list.length ? [[label, list] as [string, string[]]] : [];
  });
}

/** Five Greek groups hold a processing error in place of a role. */
const roleOf = (value = '', at: string) => {
  if (!value || value.startsWith('err_')) return '';
  if (!ROLE.test(value)) throw fail(at, `role ${value}`);
  return value;
};

const marksOf = (a: Attributes) =>
  [
    a.junction,
    a.clauseType ?? a.clausetype?.replace(/-clause$/, ''),
    a.predication,
  ].filter(value => value !== undefined);

const SPEAKING = new Set(['ἐγώ', 'σύ', 'ἡμέτερος', 'ὑμέτερος', 'σεαυτοῦ']);

/** Greek pronouns name their person only in the code, such as `P-1GS`; a few codes lack it. */
function personOf(a: Attributes): SyntaxWord['person'] {
  if (/^(?:first|second)/.test(a.person ?? '')) return 'speaks';
  if (/^[PFS]-[12]/.test(a.morph ?? '') || SPEAKING.has(a.lemma ?? ''))
    return 'speaks';
  const own =
    a.class === 'pron' && a.type !== 'relative' && a.lemma !== 'ἀλλήλων';
  return a.person === 'third' || own ? 'third' : '';
}

function wordOf(a: Attributes, t: string, at: string): SyntaxWord {
  const ref = REF.exec(a.ref ?? '');
  // STEP writes the same codes with small letters after the first.
  const code = ref?.[1].replace(/(?<=[A-Z])[A-Z]+/, rest => rest.toLowerCase());
  const book = code && STEP_BOOKS[code];
  const id = /^[on](\d{11,12}ה?)$/.exec(a['xml:id'] ?? '')?.[1];
  if (!ref || !book || !id) throw fail(at, `word ${a['xml:id']} ${a.ref}`);
  return {
    id,
    verse: `${book}.${ref[2]}.${ref[3]}`,
    no: ref[4],
    t: t.trim(),
    joined: false,
    role: roleOf(a.role, at),
    kind: a.class ?? '',
    person: personOf(a),
    marks: marksOf(a),
    referents: identifiers(a.participantref ?? a.referent),
    subjects: identifiers(a.subjref),
    frame: frameOf(a.frame, at),
  };
}

function groupOf(a: Attributes, at: string): WordGroup {
  return {
    role: roleOf(a.role, at),
    kind: a.class ?? '',
    marks: marksOf(a),
    apposed: a.rule === 'Np-Appos',
    children: [],
  };
}

/** The parts of one written word follow each other and have one number. */
function join(words: readonly SyntaxWord[]): void {
  words.forEach((word, i) => {
    const next = words[i + 1];
    word.joined = next?.verse === word.verse && next.no === word.no;
  });
}

interface State {
  name: string;
  sentences: Sentence[];
  open: WordGroup[];
  word?: {a: Attributes; t: string};
  /** Inside the running text of the sentence, which repeats its words. */
  prose: boolean;
}

function start(state: State, tag: string, a: Attributes): void {
  const {name, open, sentences} = state;
  const at = `${name}:${sentences.length}`;
  if (tag === 'sentence') {
    const tree: WordGroup = {
      role: '',
      kind: '',
      marks: [],
      apposed: false,
      children: [],
    };
    sentences.push({
      object: '',
      at: `${name}:${sentences.length + 1}`,
      tree,
      words: [],
    });
    state.open = [tree];
  } else if (tag === 'wg' || tag === 'c') {
    const group = groupOf(tag === 'c' ? {...a, class: 'name'} : a, at);
    if (!open.length) throw fail(at, 'group outside a sentence');
    open.at(-1)!.children.push(group);
    open.push(group);
  } else if (tag === 'w') state.word = {a, t: ''};
  else if (tag === 'p') state.prose = true;
  else if (!['milestone', 'chapter', 'book'].includes(tag))
    throw fail(at, `element ${tag}`);
}

function end(state: State, tag: string): void {
  const {name, open, sentences} = state;
  const at = `${name}:${sentences.length}`;
  if (tag === 'w' && state.word) {
    const word = wordOf(state.word.a, state.word.t, at);
    if (!open.length) throw fail(at, 'word outside a sentence');
    open.at(-1)!.children.push(word);
    sentences.at(-1)!.words.push(word);
    state.word = undefined;
  } else if (tag === 'wg' || tag === 'c' || tag === 'sentence') {
    const group = open.pop();
    if (group?.apposed) group.children.at(-1)?.marks.unshift('apposition');
  } else if (tag === 'p') state.prose = false;
}

/** The sentences of one file, in its order. */
export function readTrees(name: string, bytes: Uint8Array): Sentence[] {
  const xml = text(bytes).replace(/^\uFEFF/, '');
  const state: State = {name, sentences: [], open: [], prose: false};
  let at = 0;
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(xml); m; m = TOKEN.exec(xml)) {
    at = TOKEN.lastIndex;
    const [, close, tag, attributes, empty, content] = m;
    if (content !== undefined) {
      if (state.word) state.word.t += decode(content);
      else if (!state.prose && content.trim())
        throw fail(`${name}:${state.sentences.length}`, 'text outside a word');
    } else if (tag) {
      if (!close)
        start(
          state,
          tag,
          Object.fromEntries(
            [...attributes.matchAll(ATTRIBUTE)].map(([, k, v]) => [
              k,
              decode(v),
            ]),
          ),
        );
      if (close || empty) end(state, tag);
    }
  }
  if (at !== xml.length || state.open.length || !state.sentences.length)
    throw fail(name, `not read beyond character ${at}`);
  for (const sentence of state.sentences) {
    if (!sentence.words.length)
      throw fail(sentence.at, 'sentence without words');
    join(sentence.words);
    sentence.object = sentence.words[0].verse.split('.').slice(0, 2).join('.');
  }
  return state.sentences;
}
