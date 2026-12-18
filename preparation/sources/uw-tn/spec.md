# Translation Notes — preparation specification

Translation Notes, English, release v93 (commit `bbe78dee31a50730b73b6401733243e554a8402e`): the Genesis and John files `tn_GEN.tsv` and `tn_JHN.tsv`. Kind `support`, `refscheme` `nrsva`: the notes follow English verse numbering, which equals NRSVA for these two books; every projected reference is verified against the NRSVA list at indexing.

## Retention

Each row after the declared header `Reference ID Tags SupportReference Quote Occurrence Note` becomes one article. Common fields: `id` `note:<OSIS book>.<ID>`, from the supplied note ID; `k` `subj:<section>/<article>` from the SupportReference `rc://*/ta/man/<section>/<article>` (the translation topic the note applies); `p` the passage the note treats; `h` the Quote (original-language words) as supplied; `b` the Note; `by` `uW`. Source-specific fields, in this order: `occ` (Occurrence as supplied) and `tags` (Tags, where present).

Parts are `<book>.<chapter>`, with `<book>.0` for the book introduction, notes in file order.

## Transformation

- `p`: `<c>:<v>` is the verse, `<c>:<v>-<v>` the verse range, `<c>:intro` the chapter's verses and `front:intro` the book's verses, from the NRSVA list. `s` keeps the supplied reference with its book, for example `John 1:40-42`.
- `b`: the file's escaped line break `\n` becomes a line break. The wording, Markdown and links are otherwise unchanged.

## Omission

None of the supplied cells. Files of other books are not inputs of this source.

## Enrichment, references and witnesses

None.

## Check

Exact equality of the prepared and stored articles; articles per part against the input rows. A row outside the declared layout (seven cells, a declared reference form, an ID and a note), a SupportReference outside its declared form, or a duplicate note ID fails as `spec` with its line.

## Attribution

`cite.by.uW` labels each record. Licence, attribution and provider notices come from the `unfoldingword` record of `collection/licences/` (scope `unfoldingword-tn-v93`); the change note is in `notices`. This modified form names the original work by unfoldingWord but does not carry the unfoldingWord® trademark as its own name, and is shared under CC BY-SA 4.0 as the licence requires.
