# TAHOT — preparation specification

Translators Amalgamated Hebrew OT, STEPBible-Data, four files (Gen–Deu, Jos–Est, Job–Sng, Isa–Mal) at the declared commit. Kind `text`, scheme `heb-mt`, tokenization `step-heb` (one word per TAHOT word row).

## Retention

Each word row (`<Eng ref>[(<Heb ref>)]#<word no>=<text type>` and 16 tab-separated cells) becomes one word of the verse record of its native verse, in file order. Common fields, in this order:

| Field | From |
| --- | --- |
| `t` | Hebrew cell, exactly as supplied, including STEP's `/` (morpheme) and `\` (punctuation) separators, pointing, accents and the Masoretic break letters (`פ`, `ס`) where the file places them |
| `lem` | The lexical form of the root tag (`{…}`) of the Expanded Strong tags cell |
| `l` | The dStrongs cell's tags in cell order, as `strong:<tag>`, without root braces and the `+` continuation mark |
| `m` | Grammar cell, as `morph-heb:<cell>` |
| `g` | Translation cell (STEP's word gloss) |
| `rc` | `1` when the text type outside brackets contains `X` (LXX-based words reconstructed in BHS or BHK) |

Source-specific fields, in this order: `ref` (the reference cell, only when it carries a bracketed native reference), `type` (text type, e.g. `L`, `Q(K)`, `LBH`), `tr` (transliteration), `mv` (meaning variants), `sv` (spelling variants), `root` (Root dStrong+Instance), `alt` (Alternative Strongs+Instance), `conj` (Conjoin word), `tags` (Expanded Strong tags). Empty cells are omitted.

## Transformation

The reference cell is split into native label, NRSV label, word number and text type; the labels use OSIS book identifiers. The NRSV label is kept through the scheme map, the raw cell in `ref`. No wording is changed.

## Omission

- Interlinear summary lines (`# <verse>`, `#_Translation`, `#_Word+Grammar`, `#_Significant variant`) restate word-row cells. Every one of the 62 `#_Significant variant` entries of Gen–Deu at the pinned commit recurs in the Meaning Variants cell of a word row of the same verse.
- File headings and field descriptions before the first column heading (`Eng (Heb) Ref & Type`), blank lines and repeated column headings. After the first column heading, any other line that is not a word row of the declared layout fails as `spec` with its line.
- The five trailing columns are empty; a value there fails as `spec`.

## Enrichment

None.

## References

Native scheme `heb-mt`: the Hebrew reference in round brackets where the file gives one, otherwise the NRSV reference. The adapter supplies the file's own correspondences for the `scheme` operation's `from`: for every NRSV verse that receives a native verse with another label, a line for each native verse or fragment it receives. A native verse whose words go to several NRSV verses is split into fragments `i` with word spans `nw` in `step-heb` words. Lines are attributed `STEP`. Psalm superscriptions supplied under verse zero but absent from the approved NRSVA list remain native-only (`r: null`), retaining any fragment spans. No reader label is invented; other out-of-inventory correspondences fail scheme validation.

## Witnesses

None as sigla. The text type records the base reading and variant sources; variants are kept in `mv` and `sv` as supplied.

## Check

- The evidence prepared from the `basis` inputs by this specification, with the preserved records, equals the stored objects record for record (object set, order and every retained value).
- Words per native verse equal the input's word rows, and every stored word's `t` equals its nonempty Hebrew cell exactly, or is omitted for an empty Hebrew cell (the word record itself remains).

## Attribution

`cite.by.STEP` labels each record. Licence, attribution and provider notices come from the `stepbible` record of `collection/licences/` (inputs `tahot-gen-deu`, `tahot-jos-est`, `tahot-job-sng`, `tahot-isa-mal`); the change note is in `notices`.
