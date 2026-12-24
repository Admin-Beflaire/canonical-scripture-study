# UBS handbooks of animals, plants and things — preparation specification

The English XML of Fauna, Flora and Realia, version 1.1, from `ubs-open-license` at the declared commit. Kind `aid`, `refscheme` `nrsva`.

## Retention

Each `ThemLex_Entry` with wording becomes one article.

- `id`: `note:ubs-realia/<fauna|flora|realia>.<Key>`.
- `k`: the title's terms as `subj:` keys and the Hebrew and Greek lemmas as `lemma:` keys.
- `p`: each verse of the entry's references, once.
- `h`: the title; `b`: introduction, contents lines, headings, the lemmas with their transliterations and the paragraphs, in the file's order.
- `by`: `UBS`.

Parts are the three handbooks; a part over 1 MiB continues in `-2`.

## Transformation

- A reference code is book, chapter, verse and word, with an optional letter for the text. Old Testament verses have the Hebrew numbering and are labelled `heb-mt:`; New Testament verses, and verses of other books that the verse list has, keep their label. Words are not retained: a passage is a verse.
- A code in running text is written as its verse.
- A contents line or a link to another entry keeps its words and adds `[[<id>]]`.

## Omission

Pictures (they have their own terms), inline styling, and the references of books without a label.

## Enrichment, references and witnesses

None. No verse reference is added or inferred.

## Check

A reference code of another form or an entry of another layout fails as `spec`. Compare ordered article IDs, every field and the complete object set with the verified files; the wording of each body is compared with the text of its entry.

## Attribution

Licence, attribution and conditions come from the `ubs` record of `collection/licences/`; the change note is in `notices`.
