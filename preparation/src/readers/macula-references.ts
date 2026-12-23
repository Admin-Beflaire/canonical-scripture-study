/**
 * The word that an identifier in a MACULA annotation means.
 *
 * The Hebrew annotations were made on an earlier numbering of the words. It
 * counts a compound name (Bethlehem) as one word, and an article that is not
 * written as a part of its word.
 */
import type {Sentence, SyntaxWord, WordGroup} from './macula.ts';

export type Named = Pick<SyntaxWord, 't' | 'verse' | 'no'>;
export type Resolve = (id: string) => Named | undefined;

const VERSE = 8;
const WORD = 11;
/** Kinds of words that cannot be a subject or participant. */
const FUNCTION_WORDS = ['cj', 'prep', 'art', 'om', 'ptcl', 'rel'];

const grouped = <T>(items: readonly T[], keyOf: (item: T) => string) => {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
};

/** The words of each compound name. */
const names = (group: WordGroup): SyntaxWord[][] =>
  group.children.flatMap(child => {
    if ('id' in child) return [];
    return child.kind === 'name'
      ? [child.children.filter(one => 'id' in one)]
      : names(child);
  });

/** The words of one verse by the identifiers that the annotations use. */
function* counted(
  words: readonly SyntaxWord[],
  compounds: ReadonlyMap<string, Named>,
  followers: ReadonlySet<string>,
): Generator<[string, SyntaxWord, Named]> {
  const byWord = grouped(
    [...words].sort((a, b) => (a.id < b.id ? -1 : 1)),
    word => word.id.slice(0, WORD),
  );
  let extra = 0;
  for (const [start, parts] of byWord) {
    if (followers.has(start)) {
      extra++;
      continue;
    }
    const no = String(Number(start.slice(VERSE)) - extra).padStart(3, '0');
    for (const [i, part] of parts.entries()) {
      // The article that is not written stands for the noun after it.
      const word = part.t ? part : (parts[i + 1] ?? part);
      yield [
        `${start.slice(0, VERSE)}${no}${i + 1}`,
        word,
        compounds.get(word.id) ?? word,
      ];
    }
  }
}

function hebrew(sentences: readonly Sentence[]): Resolve {
  const compounds = new Map<string, Named>();
  const followers = new Set<string>();
  for (const [first, ...rest] of sentences.flatMap(({tree}) => names(tree))) {
    const t = [first, ...rest].map(word => word.t).join(' ');
    compounds.set(first.id, {...first, t});
    for (const word of rest) followers.add(word.id.slice(0, WORD));
    followers.delete(first.id.slice(0, WORD));
  }
  const words = sentences.flatMap(sentence => sentence.words);
  const index = new Map<string, Named>();
  const impossible = new Set<string>();
  for (const verse of grouped(words, word => word.id.slice(0, VERSE)).values())
    for (const [id, word, named] of counted(verse, compounds, followers)) {
      index.set(id, named);
      if (FUNCTION_WORDS.includes(word.kind)) impossible.add(id);
    }
  // A verse with an impossible reference was numbered in yet another way.
  const unsure = new Set(
    words
      .flatMap(word => [
        ...word.referents,
        ...word.subjects,
        ...word.frame.flatMap(([, ids]) => ids),
      ])
      .filter(id => !index.has(id) || impossible.has(id))
      .map(id => id.slice(0, VERSE)),
  );
  return id => (unsure.has(id.slice(0, VERSE)) ? undefined : index.get(id));
}

/** Hebrew identifiers number the parts of a word; Greek ones name the word itself. */
export function references(sentences: readonly Sentence[]): Resolve {
  const [first] = sentences[0].words;
  if (first.id.length > WORD) return hebrew(sentences);
  const index = new Map(
    sentences.flatMap(({words}) => words.map(word => [word.id, word] as const)),
  );
  return id => index.get(id);
}
