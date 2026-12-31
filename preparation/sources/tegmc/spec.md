# TEGMC — preparation specification

Translators Expansion of Greek Morphology Codes, STEPBible-Data at the declared commit. Kind `aid`, `refscheme` `nrsva` (no references are projected).

## Retention

Each record of the section `FULL MORPHOLOGY CODES`, four lines after a `$` line, becomes one article. Common fields: `id` `morph-grk:<code>`; `h` the second line, the parsing in words; `b` the third line, the explanation; `by` `STEP`. Source-specific fields, in this order: `el`, the elements of the code from the first line, and `ex`, the example of the fourth line.

The section `BRIEF LEXICAL MORPHOLOGY CODES` explains the `morph` values of the lexicons, such as `G:N-M`, which are not morphology identifiers of a text. It becomes one article, whole and as supplied: `id` `note:tegmc/brief`, `k` `subj:morphology` and `subj:brief lexical morphology codes`, `h` the heading, `b` the introduction and the table.

Parts follow the first letter of the code, records in file order; the table is the part `notes`.

## Transformation

Leading and trailing spaces of a line are removed; in the table only trailing ones. Quotation marks and the `_` marks around the word in question stay as supplied.

Three records contradict their own code and are repaired in `h` and `el`: `V-PEP-ASM` is middle or passive and accusative, not active and dative; its explanation and example describe a dative and are left out. `V-RMM-2P` and `V-RMM-2S` are imperative, not indicative. A supplied record that no longer has the wrong value fails as `spec`.

## Omission

- `V-PMO-3P`, the one expansion left in the provider's working layout. No word of TAGNT has this code.
- Header text, notices and the list of codes after the last record.

## Use with the texts

TAGNT joins the codes of a crasis with `+`; Study looks up each part. At the pinned commit every code in TAGNT has an article.

`rahlfs` uses the CATSS codes. Its noun, adjective and infinitive codes, such as `N-NSM` and `V-AAN`, are the same as here in form and meaning and lead to an article. The CATSS codes `D-APN` and `D-DSF`, of one word each, also have the form of a code here; there `D` stands for an adverb, here for a demonstrative pronoun. The other CATSS codes, such as `V-AAI3S` or `RA-NSM`, have no article and are not converted.

## Enrichment, references and witnesses

None.

## Check

A record outside the four-line layout, a missing table or a duplicate code fails as `spec`.

Compare ordered article IDs, every retained field and the complete object set directly with the verified records. Check preserved records at their stored targets.

## Attribution

`cite.by.STEP` labels each record. Licence, attribution and provider notices come from the `stepbible` record of `collection/licences/` (scope `tegmc`); the change note is in `notices`.
