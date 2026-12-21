# TBESH — preparation specification

Translators Brief lexicon of Extended Strongs for Hebrew, STEPBible-Data at the declared commit. Kind `aid`, `refscheme` `nrsva` (no references are projected).

## Retention

Each row after the declared header `eStrong# dStrong uStrong Hebrew Transliteration Morph Gloss Meaning` becomes one article. Common fields: `id` `strong:<dStrong>` (the native, disambiguated entry); `k` the eStrong and uStrong where they are Strong's numbers other than the dStrong, and `lemma:<Hebrew>`; `h` the Hebrew headword as supplied; `by` `STEP`. Source-specific fields, in this order: `rel` (the dStrong cell's relation note, such as `a Name of`), `u` (uStrong when it is not a single Strong's number), `tr`, `morph`, `gloss`.

Parts follow the thousands of the eStrong number (`H0`–`H9`), entries in file order.

## Transformation

The dStrong cell is split into its identifier and relation note.

## Omission

- The `Meaning` column, Abridged BDB by Online Bible: its notice requires Online Bible's permission before use in any project, so it is excluded; `source.json` names it with the `stepbible-tbesh-online-bible` record as excluded material.
- Header text, notices and blank or `===` lines.

## Enrichment, references and witnesses

None.

## Check

A duplicate native dStrong fails as `spec`.

Compare ordered article IDs and every retained field directly with the verified lexicon rows. The omitted Meaning column contributes no evidence field. Check preserved records at their stored targets.

## Attribution

`cite.by.STEP` labels each record. Licence, attribution and provider notices come from the `stepbible` record of `collection/licences/` (scope `tbesh`); the change note is in `notices`.
