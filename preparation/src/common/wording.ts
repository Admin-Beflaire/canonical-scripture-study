/** Shared wording of two verses: the best alignment of their words by dictionary form, rarer words counting more. */

/** What a word more or less between two shared words costs. */
const GAP = 1.5;

/** A word by its letters, without case, accents, breathings and final forms. */
export const letters = (word: string) =>
  word
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^\p{L}]/gu, '')
    .replaceAll('ς', 'σ');

/** How rare each word is: the logarithm of all verses divided by those that have it. */
export function rarityIn(verses: readonly (readonly string[])[]) {
  const counts = new Map<string, number>();
  for (const words of verses)
    for (const word of new Set(words))
      counts.set(word, (counts.get(word) ?? 0) + 1);
  return (word: string) =>
    Math.log(verses.length / (1 + (counts.get(word) ?? 0)));
}

export interface Shared {
  score: number;
  /** The places in the first verse of the words that the alignment joins. */
  at: number[];
}

/** The part of two verses that agrees best in words and their order, a few other words allowed between. */
export function sharedWording(
  here: readonly string[],
  there: readonly string[],
  rarity: (word: string) => number,
): Shared {
  let best: Shared = {score: 0, at: []};
  let above: Shared[] = there.map(() => ({score: 0, at: []}));
  const none: Shared = {score: 0, at: []};
  const less = ({score, at}: Shared): Shared => ({score: score - GAP, at});
  here.forEach((word, i) => {
    const row: Shared[] = [];
    there.forEach((other, j) => {
      const before = above[j - 1] ?? none;
      const same: Shared =
        word === other
          ? {score: before.score + rarity(word), at: [...before.at, i]}
          : less(before);
      const found = [same, less(above[j]), less(row[j - 1] ?? none)].reduce(
        (a, b) => (b.score > a.score ? b : a),
      );
      row.push(found.score > 0 ? found : none);
      if (row[j].score > best.score) best = row[j];
    });
    above = row;
  });
  return best;
}
