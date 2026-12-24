# Rules for `tbesh`, the brief Hebrew lexicon

`tbesh` gives each Hebrew and Aramaic word a short gloss and its class (`morph`), no article. Choose it for the words of a verse; for senses or a word in depth, add `bdb`.

- Ask it with `entries`, naming it in `sources`, with the words' identifiers (`l`) or `lemma:<word>`.
- `morph` classifies the word itself, not one occurrence; `entries {"keys": ["subj:morphology"], "sources": ["tehmc"]}` explains its codes.
- A gloss suggests a meaning; it does not fix the meaning in your passage.
