/**
 * The CATSS transliteration and the scripts. Words are written in Hebrew and
 * Greek letters; every sign of the notation stays as supplied. A token that
 * would not convert back exactly stays as supplied, so nothing is lost.
 */
const HEBREW: Record<string, string> = {
  ')': 'א',
  B: 'ב',
  G: 'ג',
  D: 'ד',
  H: 'ה',
  W: 'ו',
  Z: 'ז',
  X: 'ח',
  '+': 'ט',
  Y: 'י',
  K: 'כ',
  L: 'ל',
  M: 'מ',
  N: 'נ',
  S: 'ס',
  '(': 'ע',
  P: 'פ',
  C: 'צ',
  Q: 'ק',
  R: 'ר',
  '&': 'ש\u05c2',
  $: 'ש\u05c1',
  T: 'ת',
};
const FINAL: Record<string, string> = {כ: 'ך', מ: 'ם', נ: 'ן', פ: 'ף', צ: 'ץ'};
const GREEK: Record<string, string> = {
  A: 'α',
  B: 'β',
  G: 'γ',
  D: 'δ',
  E: 'ε',
  Z: 'ζ',
  H: 'η',
  Q: 'θ',
  I: 'ι',
  K: 'κ',
  L: 'λ',
  M: 'μ',
  N: 'ν',
  C: 'ξ',
  O: 'ο',
  P: 'π',
  R: 'ρ',
  S: 'σ',
  T: 'τ',
  U: 'υ',
  F: 'φ',
  X: 'χ',
  Y: 'ψ',
  W: 'ω',
  V: 'ϝ',
  ')': '\u0313',
  '(': '\u0314',
  '/': '\u0301',
  '\\': '\u0300',
  '=': '\u0342',
  '|': '\u0345',
  '+': '\u0308',
  "'": '᾿',
};

/** `<sp^>`, `[[Is 19.6]]`, `.rd`, `=%p+`, `=p%+`, `--+`, `{+}`, `=+` before no letter, and a `G` for an unidentified variant. */
const SIGNS =
  /<[\^a-z0-9][^>\s]*>?|<[A-Z][a-z][^>\s]*>?|\[\[[A-Z][a-z][^\]]*\]*|(?<!\S)\.\S+|=[a-z%?]*%[^\s]*|-+\+|\{[-+?!*]*\}|=\+(?![)(&$+A-Z])|=\??G(?!\S)/;
const HEBREW_PART = new RegExp(`(${SIGNS.source})|([)(&$+A-Z]+)`, 'g');
/** A letter that the Hebrew transliteration does not have: Greek or a stray character. */
const FOREIGN = /[AEFIOU]/;

const reversed = (table: Record<string, string>) =>
  new Map(Object.entries(table).map(([key, value]) => [value, key]));
const FROM_HEBREW = reversed(HEBREW);
const FROM_GREEK = reversed(GREEK);
const UNFINAL = reversed(FINAL);

/** Hebrew letters of a run; the last takes its final form at the end of a word. */
function hebrewRun(run: string, rest: string): string {
  const letters = [...run].map(c => HEBREW[c]);
  if (!/^[[\]*<>?]*[/)(&$+A-Z]/.test(rest)) {
    const last = letters.length - 1;
    letters[last] = FINAL[letters[last]] ?? letters[last];
  }
  return letters.join('');
}

/** The Hebrew column in script. */
export function hebrew(column: string): string {
  return column.replace(/\S+/g, token => {
    if (FOREIGN.test(token.replace(SIGNS, ''))) return token;
    const converted = token.replace(
      HEBREW_PART,
      (part: string, sign: string | undefined, run: string, i: number) =>
        sign === undefined
          ? hebrewRun(run, token.slice(i + part.length))
          : sign,
    );
    return hebrewSupplied(converted) === token ? converted : token;
  });
}

/** The Hebrew column as supplied, from its form in script. */
export function hebrewSupplied(column: string): string {
  return column.replace(/ש[\u05c1\u05c2]|[א-ת]/g, letter => {
    const plain = UNFINAL.get(letter) ?? letter;
    return FROM_HEBREW.get(plain) ?? letter;
  });
}

/**
 * Greek words of Job that the older translation lacked and that were added
 * from another one. The files write `{---%}`, the documentation `{#}`; the
 * dashes would read as a minus.
 */
const ADDED_LATER = ['{---%}', '{later}'] as const;

/** The Greek column in script. */
export function greek(column: string): string {
  return column.replaceAll(...ADDED_LATER).replace(/\S+/g, token => {
    const converted = token.replace(
      /<[^>\s]*>?|[A-Z][A-Z)(/\\=|+]*(?:'(?!'))?/g,
      word =>
        word.startsWith('<')
          ? word
          : [...word]
              .map(c => GREEK[c])
              .join('')
              .replace(/σ(?=᾿?$)/, 'ς')
              .normalize('NFC'),
    );
    return greekSupplied(converted) === token ? converted : token;
  });
}

/** The Greek column as supplied, from its form in script. */
export function greekSupplied(column: string): string {
  const [supplied, clear] = ADDED_LATER;
  return [...column.replaceAll(clear, supplied).normalize('NFD')]
    .map(c => (c === 'ς' ? 'S' : (FROM_GREEK.get(c) ?? c)))
    .join('');
}
