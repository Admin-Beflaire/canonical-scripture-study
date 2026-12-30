/**
 * What the words of a MACULA sentence point to: the referents of its pronouns,
 * and the participants and subjects of its verbs.
 */
import {OpError} from '../errors.ts';
import type {Resolve} from '../readers/macula-references.ts';
import type {SyntaxWord} from '../readers/macula.ts';

type Words = readonly SyntaxWord[];
type Ids = readonly string[];
type Frame = (readonly [string, Ids])[];

/** What a sentence is read with: its book, every word of the source by identifier, and the guesses of a letter. */
interface Around {
  at: string;
  book: string;
  resolve: Resolve;
  guessed: Guessed;
}

/** Here the writer speaks to his readers, and whom "we" and "you" mean is the source's guess. */
export const LETTERS = new Set(
  'Rom 1Cor 2Cor Gal Eph Phil Col 1Thess 2Thess 1Tim 2Tim Titus Phlm Heb Jas 1Pet 2Pet 1John 2John 3John Jude'.split(
    ' ',
  ),
);

/** Name a word by its text and place; the book only where it is another one. */
export function named(word: SyntaxWord, book: string): string {
  const [own, chapter, verse] = word.verse.split('.');
  const place = `${chapter}:${verse}!${word.no}`;
  return `${word.t} ${own === book ? place : `${own} ${place}`}`;
}

const keyOf = (ids: Ids) => [...ids].sort().join(' ');

/**
 * The participants with the one who acts always as `A0`. Where someone causes an
 * action the source calls him `AA`, and moves the others up one label.
 */
function acting(frame: SyntaxWord['frame'], at: string): Frame {
  if (!frame.some(([label]) => label === 'AA')) return frame;
  const moved: Record<string, string> = {AA: 'A0', A0: 'A1', A1: 'A2'};
  return frame
    .map(([label, ids]) => {
      if (!moved[label])
        throw new OpError('spec', 'Unexpected participant beside a causer', [
          {at, detail: label},
        ]);
      return [moved[label], ids] as const;
    })
    .sort(([a], [b]) => (a < b ? -1 : Number(a > b)));
}

/** Whether what a word points to is only the source's guess of who "I", "we" or "you" are. */
export type Guessed = (
  word: SyntaxWord,
  ids: Ids,
  own: ReadonlySet<string>,
) => boolean;

type People = Record<'speaks' | 'third', Set<string>>;
const nobody = (): People => ({speaks: new Set(), third: new Set()});

/**
 * The guesses in one book. A participle, a relative or "one another" has no
 * person of its own: it is a guess when a "we" has the same people and no "he"
 * or "they" has them, in its sentence or in the letter; not when they stand in
 * its own sentence.
 */
export function guessesIn(
  book: string,
  sentences: readonly Words[],
  resolve: Resolve,
): Guessed {
  if (!LETTERS.has(book)) return () => false;
  // "We" beside its verb is the grammar of the sentence, not a guess.
  const given = (ids: Ids, own: ReadonlySet<string>) =>
    ids.every(id => own.has(id) && resolve(id)?.person === 'speaks');
  const letter = nobody();
  const bySentence = new Map<string, People>();
  for (const words of sentences) {
    const own = new Set(words.map(word => word.id));
    const people = nobody();
    for (const word of words) {
      bySentence.set(word.id, people);
      for (const ids of [word.referents, word.subjects])
        if (word.person && ids.length && !given(ids, own))
          for (const set of [people, letter]) set[word.person].add(keyOf(ids));
    }
  }
  return (word, ids, own) => {
    if (!ids.length || word.person === 'third') return false;
    if (word.person === 'speaks') return !given(ids, own);
    const key = keyOf(ids);
    return (
      !ids.every(id => own.has(id)) &&
      [bySentence.get(word.id)!, letter].some(
        ({speaks, third}) => speaks.has(key) && !third.has(key),
      )
    );
  };
}

interface Links {
  word: SyntaxWord;
  referents: Ids;
  subjects: Ids;
  frame: Frame;
}

/** What each word points to, without guesses and without a subject that its participants name. */
function linked(words: Words, around: Around): Links[] {
  const own = new Set(words.map(word => word.id));
  const guessed = (word: SyntaxWord, ids: Ids) =>
    around.guessed(word, ids, own);
  return words.map(word => {
    const subject = keyOf(word.subjects);
    const isSubject = ([, ids]: Frame[number]) => keyOf(ids) === subject;
    const unknown = guessed(word, word.subjects);
    const frame = acting(word.frame, around.at);
    return {
      word,
      referents: guessed(word, word.referents) ? [] : word.referents,
      subjects: unknown || frame.some(isSubject) ? [] : word.subjects,
      frame: unknown ? frame.filter(part => !isSubject(part)) : frame,
    };
  });
}

/** The fields `ref`, `subj` and `frame` of a sentence. */
export function pointers(words: Words, around: Around) {
  const names = (ids: Ids) => [
    ...new Set(
      ids.map(id => {
        const word = around.resolve(id);
        return word ? named(word, around.book) : '?';
      }),
    ),
  ];
  const links = linked(words, around);
  const list = (pick: (link: Links) => Ids) =>
    links
      .filter(link => pick(link).length)
      .map(link => [named(link.word, around.book), ...names(pick(link))]);
  return {
    ref: list(link => link.referents),
    subj: list(link => link.subjects),
    frame: links
      .filter(link => link.frame.length)
      .map(({word, frame}) => {
        const participants: Record<string, string[]> = {};
        for (const [label, ids] of frame)
          participants[label] = [
            ...new Set([...(participants[label] ?? []), ...names(ids)]),
          ];
        return [named(word, around.book), participants];
      }),
  };
}
