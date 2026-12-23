# Method: word study

Use this method when the question concerns the meaning, usage or significance of a word, a root or a grammatical form.

## Scale

Scale the work to the question. A question about a word's usual meaning is answered from the lexicon articles and the context. A deeper question investigates usage. At Full depth, cover usage systematically.

## Procedure

1. **Identify the word.** Use its supplied identifier (`l`) and its lemma (`lem`) from the passage records. Homonyms keep distinct identifiers: keep them distinct and do not merge their evidence.
2. **Read the articles.** Read the articles of each available lexicon of the word's language, with their attribution: `entries` with the word's keys, naming the aids in `sources`, for example `entries {"keys": ["strong:H1285", "lemma:בְּרִית"], "sources": ["bdb", "tbesh"]}` (for Greek `tflsj` and `tbesg`); add `uw-tw` for a biblical term. For all words of a verse, call `passage` with `keys: true`, and `ns` to keep one namespace: it gives the requested verses' keys in batches; call `entries` with one batch as its `keys` and the brief `tbesh` or `tbesg` in `sources`, batch by batch as needed. Read morphology articles (`m`, from `tehmc` or `tegmc`) for forms. Follow article links `[[...]]` where they help.
3. **Meaning in context first.** Determine what the word means in the passage at hand. Dictionary senses are a range of possibilities, not meanings to add together. Do not read every sense, or the etymology, into one occurrence.
4. **Investigate usage.** Use `occurrences`: for example `occurrences {"key": "strong:H1285"}`, continuing page by page. Read representative passages with `passage` (`context: "none"` and `detail: "text"` suit many scattered verses), across books, authors and genres. Where it bears on the meaning, include the Greek translation of the Old Testament and how its translators rendered the word.
5. **Describe the extent examined.** Name each source and which occurrences you examined. If you tally positions, include variant readings and reconstructed words and exclude alternative analyses. Give the tally for the positions actually examined. For witness-specific claims, check passage membership at each position. An empty lookup leaves witness omission undetermined.
6. **State coverage.** Say which keys, sources and books you searched and what was not examined.

## Presentation

- Lead with the meaning in the passage and the evidence for it.
- Distinguish lexicon statements (attributed) from your own conclusions about usage.
- Show the word in its script, with transliteration and gloss where that helps.
