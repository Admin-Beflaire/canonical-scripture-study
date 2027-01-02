# Echoes — preparation specification

Places in the Hebrew Bible where several of the same less common words stand together again. Made by Canonical Scripture Study from TAHOT at the declared commit, by the fixed rule below. Kind `aid`, `refscheme` `nrsva`.

## Retention

One article for each verse with an echo that begins there. Fields: `id` `note:echoes/<verse>`; `p` this side, from that verse to the end of its longest echo, `{"s", "n"}`; `by` `CSS`; `to`, the echoes, the strongest first, each `[place, strength, pairs]`: the label or range of the other place, the rounded score, and the pairs `[verse here, verse there, words, part]` with the shared words in the dictionary form of TAHOT and their part of the score. Under five numbers TAHOT has, mostly or always, the dictionary form of another word; the module gives the right one: H1247 *son* (Aramaic), H1419 *great*, H5145 *crown*, H5400 *to kindle*, H8042 *left*. Words are compared by number, so no echo depends on it. A fifth element, `parallel`, marks a pair in which both places have much of the same wording in the same order. Every echo is stored on both sides, so that a passage needs only the parts of its own chapters.

Parts are the chapters of the verse, records in the order of the text. Labels are the first NRSV label of a verse; a verse that TAHOT divides over two labels ends with the last, and Hebrew verses with one label are one verse.

## The rule

- **Words.** The nouns, names, verbs, adjectives and adverbs of a verse by Strong's number; not Yahweh, not prefixes and suffixes, not the heading of a psalm. A word in 1,000 verses or more is left out. Of a verse the 30 rarest are compared.
- **The same word.** Sense letters are left off, except where a letter stands for another word spelt alike, such as `spring` beside `eye`: the module lists the numbers under which both words return. A name that five or more persons or places bear is the same word only for the same bearer, by the verse that STEP gives for its first mention. With fewer bearers it stays one word, because a father and his people then mostly belong together.
- **Two verses** match when they share at least two words and are not within 30 verses of each other in one book. The rarity of the shared words together is the logarithm of all verses divided by the other verses that have all of them, and at most the sum of the same measure for each word alone. The score is that rarity, times the sum of the squares of the rarity of each word, divided by the square root of the number of words in the other verse, counted as at least five. Two words that stand together in more than 400 verses score nothing.
- **A piece** is four verses in a row; every verse begins one. **A place** is twelve verses in a row of one book. For each verse of the piece the best match in the place counts; the shared words that a stronger match in that place already has count for three tenths, each word by the square of its rarity. The ten best places of a piece that do not overlap are kept when they score at least 50.
- Echoes whose places overlap on both sides become one: the strongest, with its score, and the pairs of verses that only the others have, each with the part it had there. Every pair of verses is kept once.
- **Much of the same wording.** Pairs of an echo are `parallel` when at least two of them, in the same order on both sides, each share three words or more and half the words of the shorter verse. Mostly both places then tell the same; short verses of numbers, names or set phrases are marked too.

The numbers were set by comparing the result with a published list of cross references that the rule does not use. An echo counts as in that list when one of its pairs of verses is: so are four in ten of the strongest echoes of an article, six in ten of the tenth of all echoes with the highest scores, and one in sixteen of the tenth with the lowest. Most echoes are therefore no more than a hint. An echo that the list lacks can be real, and a pair of rare words can meet by chance: the source gives the words and does not judge.

## Omission

Common words, synonyms, order of words within a verse, forms, the Septuagint and the New Testament.

## Check

An input outside the TAHOT layout, a label outside the NRSVA list or inputs without any echo fail as `spec`. The echoes are found again from the inputs, and every stored field is compared with them.

## Attribution

`cite.by.CSS` labels each record. Licence and attribution come from the `stepbible` record of `collection/licences/`.
