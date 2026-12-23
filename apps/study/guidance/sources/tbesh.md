# Rules for `tbesh`, the brief Hebrew lexicon

`tbesh` gives a short gloss or article for each Hebrew and Aramaic word. Choose it for the words of a verse; for a word in depth, add `bdb`.

- Ask it with `entries`, naming it in `sources`, with the words' identifiers (`l`) or `lemma:<word>`.
- `morph` classifies the word itself, not one occurrence; `entries {"keys": ["subj:morphology"], "sources": ["tehmc"]}` explains its codes.
- A gloss is a lead, not the meaning in your passage.
