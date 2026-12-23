/**
 * The MACULA syntax sources: one article per sentence, with the outline of its
 * clauses and the words that its pronouns, verbs and participants point to.
 */
import {articleKey, compareLabels} from '@css/contracts/src/data/index.ts';
import type {Adapter, Element, Mapped, Rec} from '../context.ts';
import {OpError} from '../errors.ts';
import type {Item} from '../errors.ts';
import {
  compareFields,
  compareObjects,
  fieldsWithPreserved,
  groupObjects,
} from '../checks/compare.ts';
import {readTrees} from '../readers/macula.ts';
import type {Sentence, SyntaxWord, WordGroup} from '../readers/macula.ts';
import {compact} from './text.ts';

type Child = WordGroup | SyntaxWord;
const isWord = (child: Child): child is SyntaxWord => 'id' in child;

/** A sentence with its place, and the words of the whole source by identifier. */
interface Placed extends Sentence {
  id: string;
  first: string;
  last: string;
  index: ReadonlyMap<string, SyntaxWord>;
}

/** Groups that hold one group only say nothing of their own unless they have a role. */
function unwrap(group: WordGroup): WordGroup {
  const [only, another] = group.children;
  return only && !another && !isWord(only) && !(group.role && only.role)
    ? unwrap({
        ...only,
        role: group.role || only.role,
        marks: [...group.marks, ...only.marks],
      })
    : group;
}

const CLAUSES = ['cl', 'relp'];
/** Whether a group has parts with a function of their own, and so takes several lines. */
const divided = (group: WordGroup): boolean =>
  group.children.some(
    child =>
      child.role ||
      (!isWord(child) && (CLAUSES.includes(child.kind) || divided(child))),
  );

/** The parts of a written word joined by `/`, as in TAHOT. */
const surface = (word: SyntaxWord) =>
  word.t && word.joined ? `${word.t}/` : word.t;
const spaced = (parts: readonly string[]) =>
  parts.filter(Boolean).join(' ').replaceAll('/ ', '/');

const lengthOf = (child: Child): number =>
  isWord(child)
    ? Number(!!child.t)
    : child.children.reduce((sum, one) => sum + lengthOf(one), 0);

/** The words of an undivided group, with inner groups of several words in brackets. */
function phrase(group: WordGroup): string {
  return spaced(
    group.children.map(child => {
      if (isWord(child)) return surface(child);
      const inner = phrase(child);
      const mark = child.marks.includes('apposition') ? '= ' : '';
      return lengthOf(child) > 1 && lengthOf(child) < lengthOf(group)
        ? `[${mark}${inner}]`
        : mark + inner;
    }),
  );
}

const KINDS: Record<string, string> = {
  '': 'group',
  cl: 'clause',
  relp: 'relative',
  np: 'noun phrase',
  pp: 'prepositional phrase',
  vp: 'verb phrase',
  adjp: 'adjective phrase',
  adv: 'adverb phrase',
  advp: 'adverb phrase',
  nump: 'number phrase',
  conj: 'conjunction phrase',
  cjp: 'conjunction phrase',
  ijp: 'interjection phrase',
  name: 'name',
};
const heading = ({role, kind, marks}: WordGroup) =>
  [role || KINDS[kind], ...marks].join(' ');

/** The outline: a line for each part with a function, deeper parts indented. */
function outline(group: WordGroup, depth: number): string[] {
  const lines: string[] = [];
  let plain: string[] = [];
  const line = (content: string) => lines.push('  '.repeat(depth) + content);
  const flush = () => {
    if (plain.some(Boolean)) line(spaced(plain));
    plain = [];
  };
  for (const child of group.children) {
    if (isWord(child)) {
      if (!child.role) plain.push(surface(child));
      else {
        flush();
        line(`${child.role}: ${surface(child)}`);
      }
      continue;
    }
    const inner = unwrap(child);
    flush();
    if (divided(inner)) {
      line(`${heading(inner)}:`);
      lines.push(...outline(inner, depth + 1));
    } else line(`${heading(inner)}: ${phrase(inner)}`);
  }
  flush();
  return lines;
}

/** The outline of a sentence, under a heading only where the whole has a role or a mark. */
function outlineOf(tree: WordGroup): string {
  const root = unwrap(tree);
  return outline(
    root.role || root.marks.length
      ? {role: '', kind: '', marks: [], children: [root]}
      : root,
    0,
  ).join('\n');
}

/** Name a word by its text and place; the book only where it is another one. */
function named(word: SyntaxWord, book: string): string {
  const [own, chapter, verse] = word.verse.split('.');
  const place = `${chapter}:${verse}!${word.no}`;
  return `${word.t} ${own === book ? place : `${own} ${place}`}`;
}

/**
 * The word of an identifier. A Hebrew part beyond the last one of its word
 * counts the article that is not written; it is the last part.
 */
function target(index: ReadonlyMap<string, SyntaxWord>, id: string) {
  const found = index.get(id);
  if (found?.t) return found;
  for (let part = Number(id.slice(11)); id.length === 12 && part > 0; part--) {
    const before = index.get(id.slice(0, 11) + part);
    if (before) return before;
  }
  return undefined;
}

function links({words, index, first}: Placed) {
  const book = first.split('.')[0];
  const names = (ids: readonly string[]) =>
    ids.map(id => {
      const word = target(index, id);
      return word ? named(word, book) : '?';
    });
  const list = (pick: (word: SyntaxWord) => string[]) =>
    words.flatMap(word =>
      pick(word).length ? [[named(word, book), ...names(pick(word))]] : [],
    );
  return {
    ref: list(word => word.referents),
    subj: list(word => word.subjects),
    frame: words.flatMap(word => {
      const participants: Record<string, string[]> = {};
      for (const [label, ids] of word.frame)
        (participants[label] ??= []).push(...names(ids));
      return word.frame.length ? [[named(word, book), participants]] : [];
    }),
  };
}

const passage = ({first, last}: Placed) => ({
  s: first === last ? first : `${first}-${last}`,
  n: first === last ? first : [first, last],
});

function place(sentences: readonly Sentence[]): Placed[] {
  const index = new Map<string, SyntaxWord>();
  for (const {words, at} of sentences)
    for (const word of words) {
      if (index.has(word.id))
        throw new OpError('spec', 'Word supplied twice', [
          {at, detail: word.id},
        ]);
      index.set(word.id, word);
    }
  const counts = new Map<string, number>();
  return sentences.map(sentence => {
    const verses = sentence.words.map(word => word.verse).sort(compareLabels);
    const first = verses[0];
    const count = (counts.get(first) ?? 0) + 1;
    counts.set(first, count);
    return {
      ...sentence,
      object: first.split('.').slice(0, 2).join('.'),
      id: `note:syntax.${first}${count > 1 ? `.${count}` : ''}`,
      first,
      last: verses.at(-1)!,
      index,
    };
  });
}

const fields = (sentence: Placed) =>
  ({
    id: sentence.id,
    p: [passage(sentence)],
    b: outlineOf(sentence.tree),
    by: 'MACULA',
    ...links(sentence),
  }) satisfies Rec;

/** The words of an outline in their order, without its headings and brackets. */
const outlined = (b: unknown) =>
  String(b)
    .split('\n')
    .flatMap(line =>
      line
        .replace(/^ *(?:[a-z][a-z0-9 ]*:(?: |$))?/, '')
        .replace(/\[(?:= )?|\]|(?<=^|\s)= /g, '')
        .split(/[ /]/)
        .filter(Boolean),
    )
    .join(' ');

function checkSentence(sentence: Placed, record: Rec, items: Item[]): void {
  const words = sentence.words.map(word => word.t).filter(Boolean);
  if (outlined(record.b) !== words.join(' ').replaceAll('/', ' '))
    items.push({at: sentence.at, detail: 'b: words differ from the source'});
  for (const [field, count] of [
    ['ref', sentence.words.filter(word => word.referents.length).length],
    ['subj', sentence.words.filter(word => word.subjects.length).length],
    ['frame', sentence.words.filter(word => word.frame.length).length],
  ] as const)
    if (((record[field] as unknown[] | undefined) ?? []).length !== count)
      items.push({at: sentence.at, detail: `${field}: number of words`});
}

/** An adapter over the trees that `files` gives, by name. */
export function syntaxAdapter(
  id: string,
  files: (
    inputs: ReadonlyMap<string, Uint8Array>,
  ) => Iterable<readonly [string, Uint8Array]>,
): Adapter {
  const keyOf = (sentence: Placed) => articleKey(id, sentence.object);
  return {
    read: inputs => {
      const sentences: Sentence[] = [];
      for (const [name, bytes] of files(inputs))
        sentences.push(...readTrees(name, bytes));
      return place(sentences);
    },
    map: (elements: readonly Element[]): Mapped[] =>
      [...groupObjects(elements as Placed[], keyOf)].map(([key, group]) => ({
        key,
        records: group.map(sentence => ({
          form: 'article' as const,
          record: compact(fields(sentence)),
        })),
      })),
    check: (elements, stored, options) =>
      compareObjects(
        groupObjects(elements as Placed[], keyOf),
        stored,
        (sentence, record, items) => {
          checkSentence(sentence, record, items);
          compareFields(
            record,
            fieldsWithPreserved(
              record,
              Object.entries(fields(sentence)),
              options?.preserved,
              'by',
            ),
            sentence.at,
            items,
          );
        },
      ),
  };
}
