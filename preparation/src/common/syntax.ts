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
import {references} from '../readers/macula-references.ts';
import type {Resolve} from '../readers/macula-references.ts';
import {readTrees} from '../readers/macula.ts';
import type {Sentence, SyntaxWord, WordGroup} from '../readers/macula.ts';
import {compact} from './text.ts';
import {LETTERS, guessesIn, named, pointers} from './syntax-links.ts';
import type {Guessed} from './syntax-links.ts';

type Child = WordGroup | SyntaxWord;
const isWord = (child: Child): child is SyntaxWord => 'id' in child;

/** A sentence with its place, and the words of the whole source by identifier. */
interface Placed extends Sentence {
  id: string;
  first: string;
  last: string;
  resolve: Resolve;
  guessed: Guessed;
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
const surface = ({t, joined, marks}: SyntaxWord) =>
  t && (marks.includes('apposition') ? '= ' : '') + t + (joined ? '/' : '');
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
      if (lengthOf(child) < 2 || lengthOf(child) === lengthOf(group))
        return mark + inner;
      // A part of a word that goes on after the group joins the bracket to the rest.
      return inner.endsWith('/')
        ? `[${mark}${inner.slice(0, -1)}]/`
        : `[${mark}${inner}]`;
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
      ? {role: '', kind: '', marks: [], apposed: false, children: [root]}
      : root,
    0,
  ).join('\n');
}

const bookOf = ({first}: Placed) => first.split('.')[0];
const passage = ({first, last}: Placed) => ({
  s: first === last ? first : `${first}-${last}`,
  n: first === last ? first : [first, last],
});

function place(sentences: readonly Sentence[]): Placed[] {
  const known = new Set<string>();
  for (const {words, at} of sentences)
    for (const {id} of words) {
      if (known.has(id))
        throw new OpError('spec', 'Word supplied twice', [{at, detail: id}]);
      known.add(id);
    }
  const resolve = references(sentences);
  const books = new Map<string, SyntaxWord[][]>();
  for (const {words} of sentences) {
    const book = words[0].verse.split('.')[0];
    books.set(book, [...(books.get(book) ?? []), words]);
  }
  const guesses = new Map(
    [...books].map(([book, words]) => [book, guessesIn(book, words, resolve)]),
  );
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
      resolve,
      guessed: guesses.get(first.split('.')[0])!,
    };
  });
}

const fields = (sentence: Placed) =>
  ({
    id: sentence.id,
    p: [passage(sentence)],
    b: outlineOf(sentence.tree),
    by: 'MACULA',
    ...pointers(sentence.words, {
      at: sentence.at,
      book: bookOf(sentence),
      resolve: sentence.resolve,
      guessed: sentence.guessed,
    }),
  }) satisfies Rec;

/** The words of an outline in their order, without its headings and brackets. */
const outlined = (b: unknown) =>
  String(b)
    .split('\n')
    .flatMap(line =>
      line
        .replace(/^ *(?:[a-z][a-z0-9 ]*:(?: |$))?/, '')
        .replace(/\[(?:= )?|\]|(?<=^|[\s/])= /g, '')
        .split(/[ /]/)
        .filter(Boolean),
    )
    .join(' ');

function checkSentence(sentence: Placed, record: Rec, items: Item[]): void {
  const words = sentence.words.map(word => word.t).filter(Boolean);
  if (outlined(record.b) !== words.join(' ').replaceAll('/', ' '))
    items.push({at: sentence.at, detail: 'b: words differ from the source'});
  // Guesses are left out in the letters only, and never of a "he" or "they".
  const expected = sentence.words.filter(
    word => word.person === 'third' || !LETTERS.has(bookOf(sentence)),
  );
  const listed = (...fields: ('ref' | 'subj' | 'frame')[]) =>
    new Set(
      fields.flatMap(field =>
        ((record[field] ?? []) as unknown[][]).map(([word]) => word),
      ),
    );
  const all = expected.length === sentence.words.length;
  for (const [detail, found, words] of [
    ['ref', listed('ref'), expected.filter(word => word.referents.length)],
    [
      'frame, subj',
      listed('frame', 'subj'),
      expected.filter(word => word.frame.length || word.subjects.length),
    ],
  ] as const)
    if (
      all
        ? found.size !== words.length
        : words.some(word => !found.has(named(word, bookOf(sentence))))
    )
      items.push({at: sentence.at, detail: `${detail}: words are missing`});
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
