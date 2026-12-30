# Bible Quotation Database — preparation specification

`quotations` reads this list and replaces it as a source of Study.

Luke Plant's _Bible Quotation Database_, `quotations_range.json` at the declared commit: 1,046 pairs from two lists, 719 from bible-researcher.com and 327 from kalvesmaki.com. Kind `relation`, `refscheme` `nrsva`.

## Retention

Each row becomes one relation: `id` `<a>~<b>~<list>`; `a` `scripture_reference`, the New Testament passage; `b` `quoted_from`, the Old Testament passage, each `{"s", "n"}` with the supplied reference and its label or range of labels; `by` the list, `bible-researcher` or `kalvesmaki`. The direction is `a` quotes `b`. A pair that both lists have is two relations.

Parts are the book of `a`, records ordered by the first label of `a`, then file order.

## Transformation

None beyond the labels.

## Omission

The other files of the repository hold the same pairs, as single verses or in another format, and are not acquired.

## References

English numbers; every label exists in the NRSVA list. Two properties of the database affect `kalvesmaki` and stay as supplied:

- Where the table names verses with a comma, the database has only the first: `Romans 11:8` with `Deuteronomy 29:3`, where the table has 29:3, 4.
- Where a row of the table has several passages on both sides, the database pairs each with each, so that a pair can join passages that do not belong together, such as `1 Peter 2:6` with `Isaiah 8:14`.

## Enrichment and witnesses

None.

## Check

The file is read again, and every id, endpoint and label is compared with the stored records in their order. Preserved records are checked at their stored targets.

## Attribution

`cite.by` names both lists. Licence and attribution come from the `bible-quotation-database` record of `collection/licences/`; the change note is in `notices`.
