# Rahlfs 1935 — preparation specification

Alfred Rahlfs (ed.), _Septuaginta_, 1935, in the digital text of CATSS/CCAT and Eliran Wong as published by CenterBLC in Text-Fabric (`tf/1935`) at the declared commit. Kind `text`, scheme `lxx`, tokenization `rahlfs-centerblc` (one word per Text-Fabric word node). Three files of this directory add the kaige notes, the Lagarde notes and the verse correspondences. Each is an input of its own, and preparation combines them with the text.

## Retention

Each word node becomes one word of its verse, in the supplied word order. The common fields, in this order:

| Field | From                                                                                                                                     |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `t`   | `word`, exactly as supplied                                                                                                              |
| `lem` | `lex_utf8`                                                                                                                               |
| `l`   | `strongs` as `strong:G` and four digits. 41,925 words have none and are found by their lemma; a note proposes one for some (Correction). |
| `m`   | `morphology` as `morph-grk:<code>`                                                                                                       |
| `sub` | `subverse`, exactly as supplied. It is a source-specific field.                                                                          |

`subverse` marks only part of the letters that Rahlfs prints. Some values are damaged upstream (`Jan`) or give the last number of a joined verse (`-28`). They are kept as supplied and are not used for labels.

Verse fields particular to this source, after the common ones: `text`, the name of the text where Rahlfs prints two, and `after`, the verse printed before this one where Rahlfs's order differs from the numbers (26 verses in Proverbs, Jeremiah and Daniel). The records of a chapter are stored in number order.

## Transformation

In a morphology code `.` becomes `-`, the form TAGNT uses, and the one code with a space (`N.N M`) has `_` in its place, because an identifier holds no space. Strong's numbers are filled to four digits. Wording is not transformed.

## Correction

The digital text gives some words the dictionary form, number or parsing of another word that looks like it, and has two damaged words. `corrections.ts` proposes other values for 1,611 words. The supplied values stay; every proposed value is a `cor` note by `CSS` on its verse, with the word's position `at`, its field `f` and the proposed value `x` (an empty list where the word has no number). Lookups use a proposed `lem` or `l` in place of the supplied one, and `quotations` compares by the proposed `lem`. The notes come from this module and not from the preserved records, so they have no `c`: the table holds rules by form and parsing, which preserved records cannot express.

- **Two damaged words:** `πάρεξ` for ἐτάφη, “he was buried”, in 2 Samuel 17:23 and 2 Chronicles 36:8. Their dictionary form and parsing are those of ἐτάφη, and so reads the CATSS parallel text.
- **Another dictionary form or parsing:** 697 words, such as δέομαι, to pray, under δέω, to bind; ἀποκαλύψεις, “you shall uncover”, under the noun revelation; ἤμην, “I was”, under ἐμός, my. Some of them have a dictionary form that is misspelt or a form of the text. For ἐμνήσθη and the like μιμνήσκω stands for μνάομαι, as in TAGNT.
- **Number only:** 251 words that have the right dictionary form with the number of its neighbour in the alphabet, such as παρεμβάλλω, to camp, with that of “except”, or lack the number that the same word gets elsewhere here (κατοικίζω).
- **Names:** 661 words, the most frequent persons and places of the New Testament that have no number under their Greek spelling, such as Σαλωμών, Ηλιου and Ελισαιε, get that of TAGNT. Namesakes are left out: Salma in 1 Chronicles 2, Serah in Genesis 46:17, four men called Ιωσια or Ιωσιας, the son of Obed-Edom in 1 Chronicles 26:5, and Bethlehem in Zebulun. Ibzan's Bethlehem in Judges 12 is left out as doubtful.

The places were found by comparing every word with the morphology of CATSS/CCAT and with the forms of TAGNT, by words whose parsing does not fit their dictionary form, and by forms that have another dictionary form elsewhere in the text. The places were read by kind in their verses. Differences of convention between the texts, such as εἶδον under ὁράω or a compound under its simple verb, stay as supplied, and other errors can remain.

## Omission

The other features of `tf/1935` are not acquired. `lex`, `sp`, `nu`, `gn`, `case`, `tense`, `voice`, `mood` and `degree` repeat the lemma or the morphology code, `ps` repeats the person of that code but is shifted by one word upstream, `orig_order` repeats the node order, `otype`, `oslots` and `otext` describe the format, and the glosses and dictionary (`bol_gloss`, `bol_lexeme_dict`) are excluded material. A line outside the Text-Fabric node-feature layout, a word without form, lemma, morphology or reference, or a code of an unknown shape fails as `spec`.

## References

Native scheme `lxx`: the numbers of the supplied text under the book identifiers of the collection. `Ezra` 11–23 is Nehemiah (Rahlfs's 2 Esdras), `Ps.151` the additional psalm, `Odes.12` the Prayer of Manasseh and `Dan.3.24`–`3.90` the Prayer of Azariah and the Song of the Three. Chapter 0 or verse 0 is an unnumbered prologue or title. `Odes` and `PssSol` are outside the NRSVA and have native labels only.

Where Rahlfs prints two texts, one has a suffix after the chapter number:

| Books                              | Without suffix      | With suffix                           |
| ---------------------------------- | ------------------- | ------------------------------------- |
| Judges                             | A text, `Judg.1`    | B text, `Judg.1B`                     |
| Joshua 15:21–62, 18:21–28, 19:1–45 | `Josh.15`           | A text, `Josh.15A`                    |
| Tobit                              | Sinaiticus, `Tob.1` | Vaticanus and Alexandrinus, `Tob.1BA` |
| Daniel, Susanna, Bel               | Old Greek, `Dan.1`  | Theodotion, `Dan.1Th`                 |

For Judges and Joshua the supplied text puts one text after the other under the same book code: in Judges the B text and then the A text, in Joshua the A text second. The second begins where a verse number returns after its verse has ended. The order in Judges was established from the wording: the first text is that of the CATSS/CCAT file of the B text and of Swete's edition of Vaticanus, the second that of the CATSS/CCAT file of the A text. A number that returns anywhere else fails as `spec`.

`correspondences.ndjson` holds the map lines of the scheme (`n`, `i`, `nw`, `r`, `by`). A verse without a line has the identical NRSVA label. `by` gives the basis:

- `TVTMS`: the STEPBible versification data (CC BY 4.0), reviewed for each book against Rahlfs.
- `Rahlfs`: the texts with a suffix, which share the numbering of the text without one, and `Judg.11.4`, which only the A text has. Also lines set from Rahlfs's own wording where TVTMS does not fit it: Psalm 12, reordered verses, verses that hold the content of another number, and Greek verses without a Hebrew counterpart.
- `Swete`: Greek Esther. Rahlfs prints the additions A–F within 1:1, 3:13, 4:17, 5:1–2, 8:12 and 10:3. Their verse divisions are those of Swete's edition (First1KGreek), whose words were aligned with Rahlfs's.

NRSVA verses that Rahlfs prints inside a longer verse of another chapter, for example Joshua 8:30–35 within `Josh.9.2` and parts of Exodus 36–38 and 1 Kings, have no line. The supplied text does not mark where they begin.

## Enrichment

- `kaige.ndjson`: the ranges in which the printed text belongs to the kaige revision, with status (`operative`, or `boundary` where the start is debated) and the scholarship for it. Every verse in a range gets an `ed` note by `CSS-kaige`; in an operative range the note also says to use the alternative text for the older Greek where there is one. The ranges are in Samuel–Kings, the B text of Judges, and Theodotion's Daniel, Susanna and Bel.
- `lagarde.ndjson`: for 1,284 verses in those ranges of 2 Samuel, 1 Kings and 2 Kings, the reading of Lagarde's edition of 1883 with its page and the state of its check, as an `ed` note by `CSS-Lagarde`. The notes were made from the public-domain edition. Every word on which two automatic readings differed was looked at in the scan; the other words rest on their agreement, which does not cover accents and breathings. Each note counts its words by check state. In the operative ranges of these three books, a verse where Lagarde prints exactly the words of Rahlfs has no note.

- `NOTES` in `corrections.ts`: an `ed` note by `CSS` at Psalm 13:3, whose second half has the words of Romans 3:13–18 and which Rahlfs is reported to print in brackets; the printed edition was not at hand. The digital text lost all of Rahlfs's brackets; the other places are not marked.

None of these changes the supplied text. A range or note that names no supplied verse, overlapping ranges, and a Lagarde note outside a kaige range fail as `spec`.

## Check

The supplied features and enrichment files are read again. Every chapter object, verse, order field and note, and every word field, is compared directly with the stored records, as are preserved records at their targets.

## Attribution

`cite.by` labels the kinds of notes. Licences, attribution and provider conditions come from the records `centerblc`, `eliran-wong`, `ccat`, `lagarde-google`, `stepbible` and `first1kgreek` of `collection/licences/`. The last covers the verse divisions of the Greek Esther additions in `correspondences.ndjson`, which follow Swete's edition. The change note is in `notices`.
