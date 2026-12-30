# CATSS Parallel — preparation specification

_The Parallel Aligned Text of the Greek and Hebrew Bible_, edited by Emanuel Tov in the CATSS project, in the 46 files of `religion/biblical/parallel/` at CCAT. Kind `relation`, `refscheme` `heb-mt`. The Hebrew column follows the consonants of the Michigan-Claremont BHS, the Greek column Rahlfs 1935.

It adds to TAHOT and Rahlfs the alignment of their words, the retroversions and the remarks on translation technique. The CCAT morphology of the Septuagint is not a source of its own: its words, lemmas and parsing are already in `rahlfs`.

## Retention

A file has headings (`Gen 1:1`) and under each the lines of that verse, `Hebrew<TAB>Greek`. The lines that align one Hebrew verse with one Greek verse become one relation:

| Field | Value                                                                                         |
| ----- | --------------------------------------------------------------------------------------------- |
| `id`  | `<Hebrew label>~<Greek label>`, with `---` or `--+` for a side without a counterpart          |
| `a`   | the Hebrew verse, `{"s": heading, "n": label}`                                                |
| `b`   | the Greek verse, `{"s": the verse number of the lines or else the heading, "n": lxx:<label>}` |
| `ev`  | the lines as pairs `[Hebrew, Greek]`, in the order of the file                                |
| `by`  | `CATSS`                                                                                       |

A line that names several Greek verses belongs to the relation of each, once. A line without Greek belongs with the line before it, or else the one after. A verse without any counterpart has `---` (no Greek) or `--+` (no Hebrew) as the `s` of the missing side, and repeats the label of the other side, because an endpoint needs a label.

Books that the Hebrew text lacks (Sirach, Baruch, Psalm 151) and the Greek preface of Lamentations have the Greek verse on both sides. 1 Esdras is headed by its Greek verses, and its lines name the Hebrew verse (`[cc35.1]` 2 Chronicles, `[e1.1]` Ezra, `[ne7.73]` Nehemiah), so `a` comes from the line and `b` from the heading.

Parts are the book of `a`, records ordered by the label of `a`, then file order.

## Transformation

The transliteration becomes Hebrew and Greek letters, with final forms. The notation of the source stays as it is, but for one mark: `{---%}`, on 1,347 lines and only in Job, becomes `{later}`. It marks the Greek words that the older translation of Job lacked and that were added from another one. The documentation of the source (`00.ReadReParallel.txt`) names the mark `{#}`, “Asterized passage (in Job)”. The files write that only once, in Job 30:12, where the other words of the verse have `{---%}`; it is read as the same mark. The dashes would read as a minus. Twice it stands beside `---`, where there is no Greek word. A token that would not convert back exactly keeps its supplied form (33 tokens, misprints of the source). Lines broken in two are joined, also where the mark `#` is missing.

## Omission

Verse numbers of the Greek column that only repeat `b`; those with a letter, several different ones together and those of a quoted doublet stay. The Greek prologue of Sirach and lines of Sirach 51 without a verse. `00.*` files.

## References

Hebrew labels are the numbers of the headings. In 1 Esdras a reference spelled `[e2 10]` or `[cc.35.27]` is read as `[e2.10]` and `[cc35.27]`. In Lamentations 1 the heading is one higher than the Hebrew verse. Greek labels are those of Rahlfs: the number in square brackets, or else that of the heading. `[7]` alone keeps the chapter of the heading (Nehemiah plus 10, Proverbs 25–29 plus 7). Letters are not part of the label. Joshua A has the suffix `A`, Judges B `B` and Theodotion's Daniel `Th`.

Three tables in `files.ts`, by line of the files, hold what these rules cannot give:

- `COLUMNS`: four lines without a tab.
- `HEADINGS`: headings that are missing, wrong or inside a verse, found by comparison with TAHOT.
- `GREEK`: lines whose Greek number is missing, wrong, cut off or outside Rahlfs's verse division, found by comparison with `rahlfs`. Hebrew verses of Sirach that Rahlfs does not number stand with the verse before.

The files date from 1994 to 2023. When `acquire` records another digest for a file in these tables, examine its entries again before preparation.

With these tables every label exists in TAHOT or `rahlfs`, and 99.85% of the words of `rahlfs` in the verses covered are found in the relation of their verse. Most of the rest are words that the files lack, above all in 2 Chronicles 35–36. The files also lack Baruch 3:9–5:9, Psalm 151:6–7, `Josh.18A.28`, `Jer.25.20`, `Dan.12Th.13` and the books without a Hebrew text.

## Enrichment and witnesses

None.

## Check

The files are read again. Every relation is compared with the stored record, and every stored pair is converted back to the transliteration and compared with the line. Preserved records are checked at their stored targets.

## Attribution

`cite.by.CATSS` labels each record. Licence, attribution and provider conditions come from the `ccat-parallel` record of `collection/licences/`; the change note is in `notices`.
