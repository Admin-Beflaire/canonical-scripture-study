# Rules for `tbesh`, the brief Hebrew lexicon

`tbesh` gives each Hebrew and Aramaic word a short gloss and its class (`morph`), no article. Take no meaning from it: `ubs-hebrew` has the meanings with their verses.

- Ask it with `entries`, naming it in `sources`, with the words' identifiers (`l`) or `lemma:<word>`.
- `morph` classifies the word itself, not one occurrence; `entries {"keys": ["subj:morphology"], "sources": ["tehmc"]}` explains its codes.
- The gloss sometimes puts a later church word before the name itself.
