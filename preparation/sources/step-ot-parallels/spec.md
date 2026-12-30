# STEPBible OT Parallels — preparation specification

The table "Old Testament parallels" of the STEPBible web application, `ot_parallel.json` at the declared commit: 146 rows, each with a heading, a passage and its parallels. Kind `relation`, `refscheme` `nrsva`.

## Retention

Each pair of parallel passages becomes one relation: `id` `<a>~<b>`; `a` the first passage of the row, `b` a parallel, each `{"s", "n"}` with the supplied reference and its label or range of labels; `by` `STEP`. The relation has no direction. Parallels of one row that stand together in its last cell, such as 2 Chronicles and Isaiah, are related to `a` and not to each other.

Parts are the book of `a`, records ordered by the first label of `a`, then file order.

## Transformation

Cells are split at `;`, and an item without a book has that of the item before it. A list of verses gives one relation for each unbroken range, and `s` keeps the whole item. A whole chapter gets its first and last verse. `Jer.52:31-34`, named twice in one row, gives one relation. `2Chr.11:5-13-17` is read as 11:5–17.

## Omission

The headings: many are section headings of the ESV, which the repository licence does not cover. The acquired file itself, with the headings, stays unchanged in the private maintenance storage, which Study does not read.

## References

The numbers are those of the ESV. Every label exists in the NRSVA list.

## Enrichment and witnesses

`ADDED` in the adapter holds 52 parallels that the table lacks, such as Psalm 40:13–17 with Psalm 70, Joshua 15:13–19 with Judges 1:10–15 and the tabernacle as commanded and as made (Exodus 26 with 36); their relations have `by` `CSS`. They were found by comparing the words of TAHOT by Strong's number, verse with verse, and taking the passages that share long wording in the same order; each was then read. Repetitions within one chapter, formulas of kings, offerings and lists of tribes, and single phrases are left out: `echoes` finds what is shorter. One completes the Ten Commandments, which the table has without their opening. The table itself is unchanged.

## Check

The file is read again, and every id, endpoint and label is compared with the stored records in their order. Preserved records are checked at their stored targets.

## Attribution

`cite.by.STEP` labels each record. Licence, attribution and provider notices come from the `stepbible` record of `collection/licences/` (scope `step-ot-parallels`); the change note is in `notices`.
