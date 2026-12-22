# Translation Notes — preparation specification

Translation Notes, English, release v93 (commit `bbe78dee31a50730b73b6401733243e554a8402e`): all 62 book files declared in the pinned manifest and present in the release tree. 1 Chronicles, Isaiah, Jeremiah and Ezekiel are not supplied. Kind `support`, `refscheme` `eng-uw-tn`: the source declares `ufw` versification. Supplied verse references agree with the NRSVA inventory; the Psalm superscription of Ps 90 is native-only (map `Ps.90.0` to `null`), because the approved reader inventory has no verse zero there. Map basis: pinned Translation Notes v93 and NRSVA inventory; the other references use the default correspondence. No other source scheme is changed.

## Retention

Each row after the declared header `Reference ID Tags SupportReference Quote Occurrence Note` becomes one article. Common fields: `id` `note:<OSIS book>.<ID>`, from the supplied note ID; `k` `subj:<section>/<article>` from the SupportReference `rc://*/ta/man/<section>/<article>` (the translation topic the note applies); `p` each passage the note treats; `h` the Quote (original-language words) as supplied; `b` the Note; `by` `uW`. Source-specific fields, in this order: `occ` (Occurrence as supplied) and `tags` (Tags, where present).

Parts are `<book>.<chapter>`, with `<book>.0` for the book introduction, notes in file order.

## Transformation

- `p`: `<c>:<v>` is the verse, `<c>:<v>-<v>` the verse range, `<c>:intro` the chapter's verses, `front:intro` the book's verses, `<c>:front` a Psalm superscription (native verse zero), and comma-separated individual verses separate references, not a contiguous range, from the NRSVA list including the native-only Ps 90 heading in a chapter introduction. `s` keeps the supplied reference with its book, for example `John 1:40-42`.
- `b`: the file's escaped line break `\n` becomes a line break. The wording, Markdown and links are otherwise unchanged.

## Omission

None of the supplied cells or note rows. The complete pinned release is the input extent.

## Enrichment, references and witnesses

None.

## Check

A malformed TSV layout or SupportReference, or a duplicate native note ID, fails as `spec`.

Compare ordered note IDs, passages, topic keys, marked line breaks and all other retained values directly with the verified TSV rows. Check preserved records at their stored targets.

## Attribution

`cite.by.uW` labels each record. Licence, attribution and provider notices come from the `unfoldingword` record of `collection/licences/` (scope `unfoldingword-tn-v93`); the change note is in `notices`. This modified form names the original work by unfoldingWord but does not carry the unfoldingWord® trademark as its own name, and is shared under CC BY-SA 4.0 as the licence requires.
