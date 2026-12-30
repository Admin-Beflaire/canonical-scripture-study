# UBS handbooks of animals, plants and things — preparation specification

The English XML of Fauna, Flora and Realia, version 1.1, from `ubs-open-license` at the declared commit. Kind `aid`, `refscheme` `nrsva`.

## Retention

Each `ThemLex_Entry` with wording becomes one article, apart from those under Omission.

- `id`: `note:ubs-realia/<fauna|flora|realia>.<Key>`.
- `k`: the title, and its terms inside and outside parentheses, as `subj:` keys, and the lemmas as `lemma:` keys.
- `p`: each verse of the entry's references, once.
- `h`: the title; `b`: introduction, contents lines, headings, each word with its transliteration and then its verses, and the paragraphs, in the file's order, every occurrence of the containers that repeat.
- `by`: `UBS`.

Parts are the three handbooks; a part over 1 MiB continues in `-2`.

## Transformation

- A reference code is book, chapter, verse and word, with an optional letter for the text. Old Testament verses have the Hebrew numbering and are labelled `heb-mt:`; New Testament verses, and verses of other books that the verse list has, keep their label. Words are not retained: a passage is a verse.
- A code in running or loose text is written as its verse, apart from a word it is written against. A lemma written with a marker (`\grk`, `\lat`) outside its element is read as one, and the marker is removed. A superscript verse number stands apart from the next word.
- A code of a book the verse list cannot name, and two codes supplied one digit short, are left out.
- A contents line or a link to another entry keeps its words and adds `[[<id>]]`.

## Omission

- Entries about the handbooks themselves: those with a key `0` or `0.…`, those whose title ends in `Glossary` or `Bibliography`, and every entry whose key lies under one of these. The introductions of chapters stay: they describe the land, its plants and its animals.
- In Fauna and Flora, of a section with `Content` `translation`, every paragraph without a reference code and without one of the words Hebrew, Aramaic, Greek, Septuagint or literally; a section left without paragraphs goes with its heading. These sections are mostly advice on finding a word in the reader's language; the paragraphs that stay discuss a verse or a word. Two references elsewhere to such a section may point to nothing. In Realia the sections stay whole, because they mostly explain the words and their verses.
- Pictures (they have their own terms), inline styling, and the references of books without a label.

## Enrichment, references and witnesses

None. No verse reference is added or inferred.

## Check

A reference code of another form or an entry of another layout fails as `spec`. Compare ordered article IDs, every field and the complete object set with the verified files; after the omissions above, every word of the entry's text outside the title, pictures and codes must stand in the body, unjoined and in order.

## Attribution

Licence, attribution and conditions come from the `ubs` record of `collection/licences/`; the change note is in `notices`.
