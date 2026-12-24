# Method: word study

Use this method when the question concerns the meaning, usage or significance of a word, a root or a grammatical form. A question about a word's usual meaning is answered from the lexicon articles and the context. A deeper question investigates usage. At Full depth, cover usage systematically.

## Workflow

Take the steps in this order. Within a step, follow what the evidence raises. Do not call a guide tool again whose guidance you already hold; `guide_reading` is still called for each kind whose code you use. When this method is used only as part of another kind of work, leave out the last step: that kind's last step covers it.

1. **Call `guide_reading`** with the ticket at the end of this result. It gives the code for every evidence call.
2. Where the question draws a theological conclusion, **call `guide_gods_character`,** then read the reference it names, and work in its light from here on.
3. **Identify the occurrence:** its form, dictionary form (`lem`), identifier (`l`) and grammar. Words with the same spelling and different identifiers stay distinct.
4. **Call `guide_words`.** **Read the articles:** `entries` with the word's keys and the lexicons in `sources`, for example `entries {"keys": ["strong:H1285", "lemma:בְּרִית"], "sources": ["tbesh", "bdb"]}`. For all words of a verse, `passage` with `keys: true` (and `ns`) gives the keys in batches for `entries`. Read morphology articles for forms. Follow article links `[[...]]`. Keep each source's entry and attribution distinct.
5. **Call `guide_context`.** **Meaning here first,** by the rules of `guide_words`. Do not read every sense, or the etymology, into one occurrence.
6. **Usage:** `occurrences {"key": "strong:H1285"}`, continuing page by page. Read representative passages with `passage` (`context: "none"` and `detail: "text"` suit many verses), across books, authors and genres, and the Septuagint's rendering where it bears on the meaning.
7. **Extent:** list the occurrences you rely on with their wording. Name the sources and occurrences examined. If you tally positions, include variants and reconstructed words, exclude alternative analyses and give the tally only for the positions examined. For claims about a witness, check each position in `passage`; a missing result does not show that a witness omits the word. Call a list complete only within the searched extent.
8. **Coverage:** say which keys, sources and books you searched and what was not examined.
9. Where the question draws a theological conclusion, **call `guide_interpretations`.**
10. **Call `guide_presentation`** once, with `work` naming every kind of work the question asked for (here `["word-study"]` and any other), and `translation` if you present a passage as a working translation; then write the answer in the layout.