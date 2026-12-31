# TBESG — preparation specification

Translators Brief lexicon of Extended Strongs for Greek, STEPBible-Data at the declared commit. Kind `aid`, `refscheme` `nrsva` (no references are projected).

## Retention

Each row after the declared header `eStrong dStrong uStrong Greek Transliteration Morph Gloss …` becomes one article, as for TBESH, with `b` the eighth column (Abbott-Smith, gaps filled from Middle Liddell, as edited by STEP) as supplied but for the repair below, its markup included.

Parts follow the thousands of the eStrong number (`G0`–`G9`), entries in file order.

## Transformation

The dStrong cell is split into its identifier and relation note.

## Repair

The list mark `(c)` stands in the file as `(with)`, taken for the abbreviation *c.* of Latin *cum*: `__(with)` becomes `__(c)`, 191 times. The article of ἐκχωρέω has the whole article of ἐκχύννω before it; that part is removed.

## Omission

The `Gloss` column: one or two English words that state a choice without its evidence, often a traditional one. The article gives the meanings.

Header text, notices and blank or `===` lines. The text of 30 articles, listed in `adapter.ts`. An `ed` note by `CSS` stands in its place and says where the word is treated:

- Twelve have the article of another word: ἀγράμματος that of ἀγραυλέω, κατάβασις that of καταβαρύνω, μόδιος that of μοιχαλίς, συγκαθίζω that of περικαθίζω, συμπίνω that of συμπόσιον, συμβασιλεύω that of συμβουλεύω, and six forms of σύ that of αὐτός. They were found by comparing each headword with the first Greek words of its article, by articles that stand under two unlike words, and by articles without the meaning that the `Gloss` column gives. Between words that are spelt alike one can remain.
- Eighteen have a text of Mounce's dictionary (Teknia) without its mark. TFLSJ says that it is used in this file; its entry for ἅπτω on Mounce's own site has the words of G0680. The others were recognised by their form: short meanings by part of speech, a second list, and references such as `Mt. 5:3`. What STEP itself says of Ἰουδαία and Ῥαχάβ stays.

References inside the body (`<ref='…'>`) stay in `b` and are not projected into `refs`.

## Enrichment, references and witnesses

None.

## Check

Compare ordered article IDs, every retained field, and the complete object set directly with the verified lexicon rows. Check preserved records at their stored targets.

## Attribution

`cite.by.STEP` labels each record. Licence, attribution and provider notices come from the `stepbible` record of `collection/licences/` (scope `tbesg`); the change note and the definition provenance (AS, ML, STEPBible additions, Apostolic Bible Project numbers) are in `notices`. No definition at the pinned commit is marked as Teknia/Mounce; those recognised as such are left out, so the `teknia` record does not apply.
