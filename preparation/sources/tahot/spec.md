# TAHOT — preparation specification

Translators Amalgamated Hebrew OT, STEPBible-Data, four files (Gen–Deu, Jos–Est, Job–Sng, Isa–Mal) at the declared commit. Kind `text`, scheme `heb-mt`, tokenization `step-heb` (one word per TAHOT word row).

## Retention

Each word row (`<Eng ref>[(<Heb ref>)]#<word no>=<text type>` and 16 tab-separated cells) becomes one word of the verse record of its native verse, in file order. Common fields, in this order:

| Field | From |
| --- | --- |
| `t` | Hebrew cell, exactly as supplied, including STEP's `/` (morpheme) and `\` (punctuation) separators, pointing, accents and the Masoretic break letters (`פ`, `ס`) where the file places them |
| `lem` | The lexical form of the root tag (`{…}`) of the Expanded Strong tags cell, repaired as below |
| `l` | The dStrongs cell's tags in cell order, as `strong:<tag>`, without root braces and the `+` continuation mark |
| `m` | Grammar cell, as `morph-heb:<cell>` |
| `rc` | `1` when the text type outside brackets contains `X` (LXX-based words reconstructed in BHS or BHK) |

Source-specific fields, in this order: `ref` (the complete supplied reference cell, with its original word-number padding or insertion numbering), `type` (text type, e.g. `L`, `Q(K)`, `LBH`), `tr` (transliteration), `mv` (meaning variants), `sv` (spelling variants), `root` (Root dStrong+Instance), `alt` (Alternative Strongs+Instance), `conj` (Conjoin word), `tags` (Expanded Strong tags). Empty cells are omitted.

## Transformation

The reference cell is split into native label, NRSV label, word number and text type; the labels use OSIS book identifiers. The NRSV label is kept through the scheme map, the raw cell in `ref`. Nonempty Significant variant cells become `src` verse notes attributed to `STEP`, in supplied order. The preceding verse heading is the anchor even before the first column heading. A nonempty summary without a unique native verse fails as `spec`.

Expanded Strong tags retain the original identifiers, instances, forms, root braces, continuation, delimiters and whitespace, punctuation labels, grammatical markers such as `[Obj.]`, `¿` and `emph.`, and full literal identities. An unclassified segment fails as `spec` at its line.

STEP adds the dictionary form to the text. For 566 words it is the form of another word, while the tag, the parsing and the surface are right. The adapter repairs it in `lem` and `tags`, only for these tags and only where exactly the wrong form is supplied:

| Tag | Supplied | Right | Words |
| --- | --- | --- | --- |
| `H1419A`, `H1419K` "great" | גַּל | גָּדוֹל | 512 |
| `H5145G`, `H5145H`, `H5145I` "consecration, crown" | נָסָה | נֵ֫זֶר | 24 |
| `H1247G`, `H1247H`, `H1247I`, `H1247J` Aramaic "son" | בֵּן | בַּר | 17 |
| `H8042G`, `H8042H` "left" | יְמָנִי | שְׂמָאלִי | 9 |
| `H5400` "to kindle" | שָׂלַק | נָשַׂק | 3 |
| `H5526F` "to weave" | שָׂכַךְ | סָכַךְ | 1 |

## Omission

- The Translation cell and the Expanded Strong gloss and complete sense-choice payload, including any punctuation within the sense suffix.
- Redundant summaries (`# <verse>`, `#_Translation`, `#_Word+Grammar`) and blank Significant variant cells.
- File headings and field descriptions before the first column heading (`Eng (Heb) Ref & Type`), blank lines and repeated column headings. After the first column heading, any other line that is not a word row of the declared layout fails as `spec` with its line.
- The five trailing columns are empty; a value there fails as `spec`.

## Enrichment

None.

## References

Native scheme `heb-mt`: the Hebrew reference in round brackets where the file gives one, otherwise the NRSV reference. The adapter supplies the file's own correspondences for the `scheme` operation's `from`: for every NRSV verse that receives a native verse with another label, a line for each native verse or fragment it receives. A native verse whose words go to several NRSV verses is split into fragments `i` with word spans `nw` in `step-heb` words. Lines are attributed `STEP`. Psalm superscriptions supplied under verse zero but absent from the approved NRSVA list remain native-only (`r: null`), retaining any fragment spans. No reader label is invented; other out-of-inventory correspondences fail scheme validation.

## Witnesses

None as sigla. The text type records the base reading and variant sources; variants are kept in `mv` and `sv` as supplied.

## Check

Native verse order, matched source notes and every word field are compared directly with the verified input rows. An empty surface omits `t`, preserving the word position and all its other supplied fields. Check preserved records at their stored targets.

## Attribution

`cite.by.STEP` labels each record. Licence, attribution and provider notices come from the `stepbible` record of `collection/licences/` (inputs `tahot-gen-deu`, `tahot-jos-est`, `tahot-job-sng`, `tahot-isa-mal`); the change note is in `notices`.
