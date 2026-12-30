# TFLSJ — preparation specification

Translators Formatted full LSJ Bible lexicon, STEPBible-Data at the declared commit, in its two files. Kind `aid`, `refscheme` `nrsva` (no references are projected). It gives the full Liddell-Scott-Jones entry for the words of which TBESG gives a brief definition.

## Retention

Each row after the declared header `eStrong dStrong uStrong Greek Transliteration Morph Gloss LSJ Meaning` becomes one article, as for TBESH and TBESG, with `b` the eighth column, its markup and the `title` texts of its reference marks included. An entry without a meaning in the file has no `b`.

Parts follow the first digit of the eStrong number (`G0`–`G9`), entries in file order, the first file before the second.

## Transformation

- The dStrong cell is split into its identifier and relation note.
- Every reference mark is a link to `javascript:void(0)`. That link target is removed; the mark, its text and its `title` stay.

## Omission

The `Gloss` column: one or two English words that state a choice without its evidence, often a traditional one. The article gives the meanings.

Header text, notices and blank or `===` lines. References to Scripture inside the body (`NT.Rom.5.8`, `LXX.Jer.2.2`) stay in `b` and are not projected into `refs`.

## Enrichment, references and witnesses

None.

## Check

Compare ordered article IDs, every retained field, and the complete object set directly with the verified lexicon rows. Check preserved records at their stored targets.

## Attribution

`cite.by.STEP` labels each record. Licence, attribution and provider notices come from the `stepbible` and `perseus-lsj` records of `collection/licences/` (scopes `tflsj-0-5624` and `tflsj-extra`); the change note and the origin of the entries are in `notices`. The licence of the LSJ content asks that adaptations are shared under the same licence. No entry at the pinned commit is marked as Teknia/Mounce, so the `teknia` record does not apply.
