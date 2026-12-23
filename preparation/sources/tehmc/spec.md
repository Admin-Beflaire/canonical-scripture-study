# TEHMC — preparation specification

Translators Expansion of Hebrew Morphology Codes, STEPBible-Data at the declared commit. Kind `aid`, `refscheme` `nrsva` (no references are projected).

## Retention

Each record of the section `FULL MORPHOLOGY CODES`, four lines after a `$` line, becomes one article. Common fields: `id` `morph-heb:<code>`; `h` the second line, the parsing in words; `b` the third line, the explanation; `by` `STEP`. Source-specific fields, in this order: `el`, the elements of the code from the first line, and `ex`, the example of the fourth line.

The section `BRIEF LEXICAL MORPHOLOGY CODES` explains the `morph` values of the lexicons, such as `H:N-M`, which are not morphology identifiers of a text. It becomes one article, whole and as supplied: `id` `note:tehmc/brief`, `k` `subj:brief lexical morphology codes`, `h` the heading, `b` the introduction and the table.

Parts follow the first letter of the code, records in file order; the table is the part `brief`.

## Transformation

Leading and trailing spaces of a line are removed; in the table only trailing ones. Quotation marks and the `_` marks around the word in question stay as supplied.

## Omission

- Header text, notices and the general explanation of the elements.

## Use with TAHOT

TAHOT joins the codes of one word with `/` or `\` and gives the language letter once: `HC/Ncmsa` is `HC` and `HNcmsa`. The file expands the single codes only, so Study looks up each part. At the pinned commit every part of the 3,080 codes in TAHOT has an article, except the bare `H` of 27 words that carry no analysis.

## Enrichment, references and witnesses

None.

## Check

A record outside the four-line layout, a missing table or a duplicate code fails as `spec`.

Compare ordered article IDs, every retained field and the complete object set directly with the verified records. Check preserved records at their stored targets.

## Attribution

`cite.by.STEP` labels each record. Licence, attribution and provider notices come from the `stepbible` record of `collection/licences/` (scope `tehmc`); the change note is in `notices`.
