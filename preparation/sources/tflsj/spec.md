# TFLSJ — preparation specification

Translators Formatted full LSJ Bible lexicon, STEPBible-Data at the declared commit, in its two files. Kind `aid`, `refscheme` `nrsva` (no references are projected). It gives the full Liddell-Scott-Jones entry for the words of which TBESG gives a brief definition.

## Retention

Each row after the declared header `eStrong dStrong uStrong Greek Transliteration Morph Gloss LSJ Meaning` becomes one article, as for TBESH and TBESG, with `b` the eighth column but for the repair below, its markup and the `title` texts of its reference marks included. An entry without a meaning in the file has no `b`.

Parts follow the first digit of the eStrong number (`G0`–`G9`), entries in file order, the first file before the second.

## Transformation

- The dStrong cell is split into its identifier and relation note.
- Every reference mark is a link to `javascript:void(0)`. That link target is removed; the mark, its text and its `title` stay.

## Repair

STEP added a date and a full name to the references of LSJ. `references.ts` repairs what is wrong in them, in 36,477 marks and some running text:

- **Centuries the wrong way round:** `5th-6th c.BC` (or `5-6th`), given for Plato, Xenophon, Aristophanes and others, is `5th-4th c.BC`; `4th-5th c.BC` (or `4-5th`), given for Aeschylus, Simonides, Pythagoras and others, is `6th-5th c.BC`.
- **Another author:** an abbreviation that several authors share in LSJ, such as *Democr.*, *Alex.* or *Ath.*, was read as the wrong one of them, mostly a poet of an epigram: Democritus Epigrammaticus for the philosopher, Alexander the rhetor for Alexis, Demosthenes for Dio Chrysostomus (*D.Chr.*), and some twenty more, all in the table of the module. What follows the name, a fragment number, a title or the rest of the abbreviation, tells which author is meant; without that, and where only the name stands between brackets, it stays.
- **An initial read as an author:** after a number LSJ names the editor by a letter, as in `“Rh.” 1.256 S.`; the file has Sophocles there. The letters *A.*, *B.*, *D.*, *J.* and *S.* are put back where no number or title follows the name, and so are `A.D.` after a year and `I.-E.` (Indo-European), read as Apollonius Dyscolus and Euripides.
- **Others:** *Magn.Mae.* is the city Magnesia, *Cypr.* the Cyprian dialect, or before “fragment” the poem Cypria: they have no date. Heniochus and Dieuches are of the 4th century before Christ, not after. `Legal icographus` is `Lexicographus`.

Names and dates follow the list of authors in LSJ's own front matter (Perseus edition). It has no date for Hephaestio the grammarian, Satyrus the historian, Ptolemaeus Euergetes, Heniochus and Dieuches; theirs is commonly known. All dated authors were compared with that list. Some 80 marks in small groups remain wrong, among them manuscripts of the Septuagint read as authors (`codex` followed by Aeschylus is codex A).

The text of a mark, such as `Refs 5th c.BC+`, gives the first century of the earliest date in it. It is made anew where a reference is repaired: 7,110 times.

## Omission

The `Gloss` column: one or two English words that state a choice without its evidence, often a traditional one. The article gives the meanings.

The text of fourteen articles that belongs to another word, listed in `adapter.ts`: ἆ, εἴκω, διαγινώσκω, ἐκδοχή, μακαρισμός, μεταβαίνω, Σαούλ (two), τομώτερος, ὕστερον, ἀλάλαγμα, ἐπιτοαυτό, Ἰουδαϊστί and γένημα (G20194). They were found as in TBESG. An `ed` note by `CSS` stands in its place and says where the word is treated.

Header text, notices and blank or `===` lines. References to Scripture inside the body (`NT.Rom.5.8`, `LXX.Jer.2.2`) stay in `b` and are not projected into `refs`.

## Enrichment, references and witnesses

None.

## Check

Compare ordered article IDs, every retained field, and the complete object set directly with the verified lexicon rows. Check preserved records at their stored targets.

## Attribution

`cite.by.STEP` labels each record. Licence, attribution and provider notices come from the `stepbible` and `perseus-lsj` records of `collection/licences/` (scopes `tflsj-0-5624` and `tflsj-extra`); the change note and the origin of the entries are in `notices`. The licence of the LSJ content asks that adaptations are shared under the same licence. No entry at the pinned commit is marked as Teknia/Mounce, so the `teknia` record does not apply.
