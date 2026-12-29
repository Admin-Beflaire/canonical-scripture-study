# Echoes — preparation specification

Places where several of the same less common words stand together again, within the Hebrew Bible and within the Greek New Testament. Made by Canonical Scripture Study from TAHOT and TAGNT at the declared commit, by the fixed rule below. The two texts are never compared with each other. Kind `aid`, `refscheme` `nrsva`.

## Retention

One article for each verse with an echo that begins there. Fields: `id` `note:echoes/<verse>`; `p` this side, from that verse to the end of its longest echo, `{"s", "n"}`; `by` `CSS`; `to`, the echoes, the strongest first, each `[place, strength, pairs]`: the label or range of the other place, the rounded score, and the pairs `[verse here, verse there, words]` with the shared words in the dictionary form of the text. Every echo is stored on both sides, so that a passage needs only the parts of its own chapters.

Parts are the chapters of the verse, records in the order of the text. Labels are the first NRSV label of a verse; a verse that the text divides over two labels ends with the last, and verses with one label are one verse.

## The rule

- **Words.** The nouns, names, verbs, adjectives and adverbs of a verse by Strong's number, without sense letter. Hebrew: not Yahweh, not prefixes and suffixes, not the heading of a psalm. Greek: only words whose type has `N`, those of the critical text, and not `be`. A Hebrew word in 1,000 verses or more is left out, a Greek one in 345 or more, the same share of the verses. Of a verse the 30 rarest are compared.
- **Two verses** match when they share at least two words and are not within 30 verses of each other in one book. The rarity of the shared words together is the logarithm of all verses divided by the other verses that have all of them, and at most the sum of the same measure for each word alone. The score is that rarity squared, times the number of words, divided by the square root of the number of words in the other verse, counted as at least five. Two words that stand together in more than 400 verses, in Greek 135, score nothing.
- **A piece** is four verses in a row; every verse begins one. **A place** is twelve verses in a row of one book. For each verse of the piece the best match in the place counts; the shared words that a stronger match in that place already has count for three tenths, each word by the square of its rarity. The ten best places of a piece that do not overlap are kept when they score at least 50, in Greek 40, because rarity counts lower in a shorter text.
- Of echoes between overlapping places on both sides only the strongest is kept.

The numbers were set by comparing the result with a published list of cross references that the rule does not use: the strongest echo of an article is in that list for four in ten, the tenth of all echoes with the highest scores for six in ten, that with the lowest for one in eight. An echo that the list lacks can be real, and a pair of rare words can meet by chance: the source gives the words and does not judge.

## Omission

Common words, synonyms, order of words, forms, the Septuagint, and links between the two Testaments.

## Check

An input outside the TAHOT or TAGNT layout, a label outside the NRSVA list or a text without any echo fail as `spec`. The echoes are found again from the inputs, and every stored field is compared with them.

## Attribution

`cite.by.CSS` labels each record. Licence and attribution come from the `stepbible` record of `collection/licences/`.
