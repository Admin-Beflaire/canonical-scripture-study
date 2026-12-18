# OpenBible.info cross references — preparation specification

`cross-references.zip` from OpenBible.info, member `cross_references.txt` (rolling snapshot; its header line names the date). Kind `relation`, `refscheme` `eng-openbible`.

## Retention

Each row `From Verse<TAB>To Verse<TAB>Votes` becomes one relation: `id` `<from>~<to>`; `a` and `b` `{"s": supplied, "n": label}` or, for a range `X-Y`, `{"s", "n": [X, Y]}`; `by` `OB`; source-specific `votes` (integer, possibly negative). The supplied direction is `a` (From) to `b` (To).

Parts are the book of `a`, records ordered by `a`'s first label, then file order.

## Transformation

None beyond splitting a range at `-`.

## Omission

The header line. Rows with another column count, or a reference that is not an OSIS verse label or verse range, fail as `spec`.

## References

Labels are OSIS verse labels in English numbering. At the snapshot of 2026-12-14 every label except `2Cor.13.14` exists in the NRSVA list; the `eng-openbible` map therefore needs its 2 Corinthians 13:12–14 correspondence, set by the `scheme` operation at intake, and is otherwise the default.

## Enrichment and witnesses

None.

## Check

Exact equality of the prepared and stored relations; relations per part against the input rows. A duplicate pair fails as `spec`.

## Attribution

`cite.by.OB`: OpenBible.info Bible Cross References, CC BY 4.0, https://www.openbible.info/labs/cross-references/; licence: the `openbible` record of `collection/licences/` (scope `openbible-cross-references`); change notice in `notices`.
