# OpenBible.info cross references — preparation specification

`cross-references.zip` from OpenBible.info, member `cross_references.txt` (rolling snapshot; its header line names the date). Kind `relation`, `refscheme` `eng-openbible`.

## Retention

Each row `From Verse<TAB>To Verse<TAB>Votes` with more than zero votes becomes one relation: `id` `<from>~<to>`; `a` and `b` `{"s": supplied, "n": label}` or, for a range `X-Y`, `{"s", "n": [X, Y]}`; `by` `OB`. The supplied direction is `a` (From) to `b` (To).

Parts are the book of `a`, records ordered by `a`'s first label, then `b`'s, in Bible order, then file order.

## Transformation

None beyond splitting a range at `-`.

## Omission

The header line. The votes, by which readers of a website supported or rejected a pair: they show how well known a verse is more than how good the link is. Rows with zero or negative votes. Rows with another column count, or a reference that is not an OSIS verse label or verse range, fail as `spec`.

## References

Labels are OSIS verse labels in English numbering. At the snapshot of 2026-12-14 every label except `2Cor.13.14` exists in the NRSVA list; the `eng-openbible` map therefore needs its 2 Corinthians 13:12–14 correspondence, set by the `scheme` operation at intake, and is otherwise the default.

## Enrichment and witnesses

None.

## Check

Compare ordered relation IDs, both endpoints and attribution directly with the verified table rows. Check preserved records at their stored targets.

## Attribution

`cite.by.OB` labels each record. Licence, attribution and provider notices come from the `openbible` record of `collection/licences/` (scope `openbible-cross-references`); the change note is in `notices`.
