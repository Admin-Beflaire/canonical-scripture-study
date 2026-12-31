# TFLSJ — preparation specification

Translators Formatted full LSJ Bible lexicon, STEPBible-Data at the declared commit, in its two files. Kind `aid`, `refscheme` `nrsva` (no references are projected). It gives the full Liddell-Scott-Jones entry for the words of which TBESG gives a brief definition.

## Retention

Each row after the declared header `eStrong dStrong uStrong Greek Transliteration Morph Gloss LSJ Meaning` becomes one article, as for TBESH and TBESG, with `b` the eighth column but for the repair below, its markup and the `title` texts of its reference marks included. An entry without a meaning in the file has no `b`.

Parts follow the first digit of the eStrong number (`G0`–`G9`), entries in file order, the first file before the second.

## Transformation

- The dStrong cell is split into its identifier and relation note.
- Every reference mark is a link to `javascript:void(0)`. That link target is removed; the mark, its text and its `title` stay.

## Repair

STEP added a date and a full name to the references of LSJ. `references.ts` repairs what is wrong in them, in 34,190 marks and some running text:

- **Centuries the wrong way round:** `5th-6th c.BC`, given for Plato, Xenophon, Aristophanes and others, is `5th-4th c.BC`; `4th-5th c.BC`, given for Aeschylus, Simonides, Pythagoras and others, is `6th-5th c.BC`.
- **Another person:** where LSJ in the Perseus edition has *Democr.*, *Heraclit.*, *Alex.*, *Metrod.* and *Ptol.*, some references have a later namesake: they get Democritus, Heraclitus and Metrodorus the philosophers, Alexis the comic poet, and Ptolemaeus the mathematician. *Alex.Aphr.* and *Alex.Trall.* are Alexander of Aphrodisias and of Tralles. What follows the name, a fragment number or a title, tells which; without that it stays.
- **Others:** Hephaestio the grammarian is of the 2nd century AD; *Cypr.* is the Cyprian dialect, or the poem Cypria before “fragment”, both without the date that belongs to neither; `Legal icographus` is `Lexicographus`.

The text of a mark, such as `Refs 5th c.BC+`, gives the first century of the earliest date in it. It is made anew where a reference is repaired: 6,176 times. The dates of the other authors were read in a list of the most cited and not checked one by one.

## Omission

The `Gloss` column: one or two English words that state a choice without its evidence, often a traditional one. The article gives the meanings.

The text of twelve articles that belongs to another word, listed in `adapter.ts`: διαγινώσκω, ἐκδοχή, μακαρισμός, μεταβαίνω, Σαούλ (two), τομώτερος, ὕστερον, ἀλάλαγμα, ἐπιτοαυτό, Ἰουδαϊστί and γένημα (G20194). They were found as in TBESG. An `ed` note by `CSS` stands in its place and says where the word is treated.

Header text, notices and blank or `===` lines. References to Scripture inside the body (`NT.Rom.5.8`, `LXX.Jer.2.2`) stay in `b` and are not projected into `refs`.

## Enrichment, references and witnesses

None.

## Check

Compare ordered article IDs, every retained field, and the complete object set directly with the verified lexicon rows. Check preserved records at their stored targets.

## Attribution

`cite.by.STEP` labels each record. Licence, attribution and provider notices come from the `stepbible` and `perseus-lsj` records of `collection/licences/` (scopes `tflsj-0-5624` and `tflsj-extra`); the change note and the origin of the entries are in `notices`. The licence of the LSJ content asks that adaptations are shared under the same licence. No entry at the pinned commit is marked as Teknia/Mounce, so the `teknia` record does not apply.
