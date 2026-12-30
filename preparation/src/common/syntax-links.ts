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

/** What a sentence is read with: its book, and every word of the source by identifier. */
interface Around {
  at: string;
  book: string;
  resolve: Resolve;
}

/** Here the writer speaks to his readers, and whom "we" and "you" mean is the source's guess. */
export const LETTERS = new Set(
  'Rom 1Cor 2Cor Gal Eph Phil Col 1Thess 2Thess 1Tim 2Tim Titus Phlm Heb Jas 1Pet 2Pet 1John 2John 3John Jude'.split(
    ' ',
  ),
);

/** Name a word by its text and place; the book only where it is another one. */
function named(word: SyntaxWord, book: string): string {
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

/**
 * Whether these words are only whom the source takes "I", "we" or "you" of a
 * letter to be. A participle without a person of its own follows the sentence.
 */
function guessing(words: Words, {book, resolve}: Around) {
  if (!LETTERS.has(book)) return () => false;
  const own = new Set(words.map(word => word.id));
  const pointed = (person: SyntaxWord['person']) =>
    new Set(
      words
        .filter(word => word.person === person)
        .flatMap(word => [word.referents, word.subjects])
        // "We" beside its verb is the grammar of the sentence, not a guess.
        .filter(ids =>
          ids.some(id => !own.has(id) || resolve(id)?.person !== 'speaks'),
        )
        .map(keyOf),
    );
  const said = pointed('speaks');
  const others = pointed('third');
  return (word: SyntaxWord, ids: Ids) =>
    said.has(keyOf(ids)) &&
    (word.person === 'speaks' || !others.has(keyOf(ids)));
}

interface Links {
  word: SyntaxWord;
  referents: Ids;
  subjects: Ids;
  frame: Frame;
}

/** What each word points to, without guesses and without a subject that its participants name. */
function linked(words: Words, around: Around): Links[] {
  const guessed = guessing(words, around);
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

/** The words an identifier stands for: for a pronoun of another sentence, what it refers to. */
function followed(
  id: string,
  own: ReadonlySet<string>,
  around: Around,
  passed: Ids = [],
): (SyntaxWord | undefined)[] {
  const word = around.resolve(id);
  const speaker = word?.person === 'speaks' && LETTERS.has(around.book);
  if (word?.kind !== 'pron' || own.has(word.id) || speaker) return [word];
  const next = word.referents.filter(
    one => one !== id && !passed.includes(one),
  );
  return next.length
    ? next.flatMap(one => followed(one, own, around, [...passed, id]))
    : [word];
}

/** The fields `ref`, `subj` and `frame` of a sentence. */
export function pointers(words: Words, around: Around) {
  const own = new Set(words.map(word => word.id));
  const names = (ids: Ids) => [
    ...new Set(
      ids
        .flatMap(id => followed(id, own, around))
        .map(word => (word ? named(word, around.book) : '?')),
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
