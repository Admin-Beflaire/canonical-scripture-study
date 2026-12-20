# TAGNT — preparation specification

Translators Amalgamated Greek NT, STEPBible-Data, two files (Mat–Jhn, Act–Rev) at the declared commit. Kind `text`, scheme `grk-na`, tokenization `step-grk` (one word per TAGNT word row).

## Retention

Each word row becomes one word of the verse record of its native verse, in file order. Common fields, in this order:

| Field | From |
| --- | --- |
| `t` | Greek cell before its ` (transliteration)`, exactly as supplied, including brackets such as `[[` |
| `lem` | Dictionary form: the part of the "Dictionary form = Gloss" cell before `=` |
| `l` | Each `dStrong` of the "dStrongs = Grammar" cell (several for a crasis joined by ` + `), as `strong:<tag>`; four- or five-digit STEP identifiers with optional letter suffix |
| `m` | The grammar codes of that cell, joined by `+`, as `morph-grk:<codes>` |
| `g` | The gloss after `=` of the dictionary cell |
| `w` | The editions cell's witness names, without displacement notes, including the common eight-edition set NA28, NA27, Tyn, SBL, WH, Treg, TR and Byz |

Source-specific fields, in this order: `ref` (reference cell, only when it carries a bracketed reference), `type` (word type, e.g. `NKO`, `K(o)`), `tr` (transliteration), `ed` (editions cell as supplied, only when it carries displacement notes `«`/`»`), `mv` (meaning variants), `sv` (spelling variants), `sub` (sub-meaning), `conj` (conjoin word), `ss` (sStrong+Instance), `alt` (Alt Strongs), `nt` (`^`/`v` variant notes). Empty cells are omitted.

## Transformation

The Greek cell is split at its last ` (…)` into wording and transliteration, and the dictionary and analysis cells at `=`; together the parts give the cells back. The reference cell is split as for TAHOT.

## Omission

- The English translation cell, based on the Berean Study Bible, and the Spanish translation cell are supplied Bible translations.
- Interlinear summary lines restate word-row cells. The significant-variant values recur in the word-level Meaning variants of the same source verse, where transcription and explanatory material are retained. The preview uses typographic gloss markers.
- File headings and field descriptions before the first column heading (`Word & Type`), blank lines and repeated column headings. After the first column heading, any other line that is not a word row of the declared layout fails as `spec` with its line. The three trailing columns are empty; a value there fails as `spec`.

## Enrichment

None.

## References

Native scheme `grk-na`: the Nestle-Aland reference in round brackets where the file gives one, otherwise the NRSV reference. KJV `[ ]` and other `{ }` references stay in `ref`. Correspondences are supplied as for TAHOT, attributed `STEP`.

## Witnesses

The effective `cite.w` inventory combines the Editions declarations of the verified inputs with the literal identities in their word rows. A declaration remains in the inventory even with zero attestations. Source metadata supplies descriptions for attributable sigla. Unresolved descriptions preserve the literal siglum. Displacement markers do not identify separate witnesses, and `ed` retains them. Blank, ambiguous or malformed membership fails as `spec`. The adapter emits explicit membership for each word, including the common eight-edition subset. Each witness's text is its words in stream order.

## Check

Compare each stored native verse and word field directly with the verified input rows, including exact witness membership, variants and analyses. Omitted qualification is valid only where the raw membership includes the entire effective inventory. Check preserved records at their stored targets.

## Attribution

`cite.by.STEP` labels each record. Licence, attribution and provider notices come from the `stepbible` record of `collection/licences/` (inputs `tagnt-mat-jhn`, `tagnt-act-rev`); the change note is in `notices`.
