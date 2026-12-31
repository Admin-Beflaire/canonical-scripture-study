# Rules for `tbesg`, the brief Greek lexicon

`tbesg` brings together three works; the mark at the end of an article says which. `(AS)`: Abbott-Smith's lexicon of the New Testament (1922), about half. `(ML)`: the Middle Liddell, on classical Greek, mostly for words of the Septuagint. Without a mark: brief notes of STEP Bible. Choose it for the words of a verse; for a word in depth, add `tflsj`.

- Ask it with `entries`, naming it in `sources`, with the words' identifiers (`l`) or `lemma:<word>`.
- `morph` classifies the word itself, not one occurrence; `entries {"keys": ["subj:morphology"], "sources": ["tegmc"]}` explains its codes.
- `(AS)` is strong on what the word renders in the Greek Old Testament, given in square brackets, and on its use before the New Testament.
- `(AS)` was written from within the church: for the great words of faith some meanings are headed by a doctrine instead of a use, and its translations are often the traditional ones.
- After `SYN.` `(AS)` compares words of like meaning, mostly from books of the nineteenth century, and draws finer lines than the texts do. A difference between two words counts only where the passages themselves show it.
- An article with a note in `n` and no text: follow the note.
- `(ML)` shows how Greek authors used the word, often centuries earlier; that is no evidence of its own for a biblical verse.
