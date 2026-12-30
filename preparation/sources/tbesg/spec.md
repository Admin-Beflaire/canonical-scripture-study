# TBESG — preparation specification

Translators Brief lexicon of Extended Strongs for Greek, STEPBible-Data at the declared commit. Kind `aid`, `refscheme` `nrsva` (no references are projected).

## Retention

Each row after the declared header `eStrong dStrong uStrong Greek Transliteration Morph Gloss …` becomes one article, as for TBESH, with `b` the eighth column (Abbott-Smith, gaps filled from Middle Liddell, as edited by STEP) exactly as supplied, its markup included.

Parts follow the thousands of the eStrong number (`G0`–`G9`), entries in file order.

## Transformation

The dStrong cell is split into its identifier and relation note.

## Omission

The `Gloss` column: one or two English words that state a choice without its evidence, often a traditional one. The article gives the meanings.

Header text, notices and blank or `===` lines. References inside the body (`<ref='…'>`) stay in `b` and are not projected into `refs`.

## Enrichment, references and witnesses

None.

## Check

Compare ordered article IDs, every retained field, and the complete object set directly with the verified lexicon rows. Check preserved records at their stored targets.

## Attribution

`cite.by.STEP` labels each record. Licence, attribution and provider notices come from the `stepbible` record of `collection/licences/` (scope `tbesg`); the change note and the definition provenance (AS, ML, STEPBible additions, Apostolic Bible Project numbers) are in `notices`. No definition at the pinned commit is marked as Teknia/Mounce, so the `teknia` record does not apply and nothing is excluded.
