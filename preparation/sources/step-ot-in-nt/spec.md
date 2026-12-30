# STEPBible OT in NT — preparation specification

`quotations` reads this list and replaces it as a source of Study.

The table "Old Testament used in New Testament" of the STEPBible web application, `ot_in_nt_refs.json` at the declared commit: 471 rows, each with a New Testament passage, the Old Testament passages it uses and a quotation text. Kind `relation`, `refscheme` `nrsva`. It includes allusions as well as quotations and does not mark the difference.

## Retention

Each pair of a New Testament and an Old Testament passage becomes one relation: `id` `<a>~<b>`; `a` the New Testament passage, `b` the Old Testament passage, each `{"s", "n"}` with the supplied reference and its label or range of labels; `by` `STEP`. The direction is `a` uses `b`.

Parts are the book of `a`, records ordered by the first label of `a`, then file order.

## Transformation

The Old Testament cell is split at `;`. A list of verses, such as `Gen.37:4, 11, 28`, gives one relation for each unbroken range, and `s` keeps the whole list. A verse that a row names twice gives one relation. For `ff` the label is that of the named verses only, because the end is not given.

## Omission

The third cell is ESV wording. It is not read into a record, a check result or an error message. The acquired file itself, with this wording, stays unchanged in the private maintenance storage, which Study does not read.

## References

The numbers are those of the ESV; every label exists in the NRSVA list, and none lies where the two differ. Two tables in the adapter hold the exceptions, found by comparison with TAHOT, `bible-quotations` and `openbible-xrefs`:

- `HEBREW`: ten pairs whose Old Testament verse has its Hebrew number, for example `Ps.41:10` at John 17:12. They have a `heb-mt` label. In other pairs where the number could be Hebrew, the English number fits, or the text does not decide, and the English number stands.
- `MISPRINTS`: `2Kgs.10:1` at Luke 11:30–31 is 1 Kings 10:1, the queen of Sheba. An `ed` note by `CSS` gives the supplied reference.

Loose or doubtful pairs of the list stay as supplied.

## Enrichment and witnesses

None.

## Check

The file is read again, and every id, endpoint, note and label is compared with the stored records in their order. Preserved records are checked at their stored targets.

## Attribution

`cite.by` labels the records and the correction. Licence, attribution and provider notices come from the `stepbible` record of `collection/licences/` (scope `step-ot-in-nt`); the change note is in `notices`.
