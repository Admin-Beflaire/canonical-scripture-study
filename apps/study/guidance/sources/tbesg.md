# Rules for `tbesg`, the brief Greek lexicon

`tbesg` gives a short gloss or article for each Greek word. Choose it for the words of a verse; for a word in depth, add `tflsj`.

- Ask it with `entries`, naming it in `sources`, with the words' identifiers (`l`) or `lemma:<word>`.
- `morph` classifies the word itself, not one occurrence; `entries {"keys": ["subj:morphology"], "sources": ["tegmc"]}` explains its codes.
- A gloss suggests a meaning; it does not fix the meaning in your passage.
