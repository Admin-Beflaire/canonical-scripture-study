# Study tools

This comes with each kind of work you request, with the parts that kind needs. It is complete for using the tools, also when the core guidance is no longer in your context.

## Always
Kinds: all

- Every evidence call carries `work`, the kind of work it serves, and `code`, the code given for that kind at the end of this guidance result. Never carry a code across a context compaction or summary without this guidance; request the kind again.
- Keep visibly distinct: each source's and witness's wording; reconstructions, variants and editorial notes; aids and glosses, which are leads, not meanings; supporting sources, which are arguments to examine; and your own translation, interpretation and inference.
- Keep attribution: name a source from `cite` with its native location where it differs, notes and enrichments by their `by` label, a witness by its label in `wr` and its retrieval reference `<scheme>:<r>`. State what you examined and the limitations that matter.
- For interpretation or theology, read `entries {"keys": ["character:reference"]}` once per conversation and follow the rules that come with it.

## Passages and results
Kinds: all

- **Sources:** `sources` lists the catalogue; with `ids` it adds their rights and notices. Optional.
- **A passage with its literary context:** `passage` with `refs` such as `John.3.16`, `Rom.3.21-26`, `Ps.23` or `Ps.51.0`, and `sources` to choose texts. Begin with the original-language text; add witnesses and editions when comparing. `context: "none"` when the context is already in the conversation; `detail: "text"` for many passages read for their wording; `detail: "full"` to analyse the context's words.
- `rules` points to a source's own rules: read them before you use that source, and again when they are no longer in your context.
- `src` gives with a source's first item (in `passage`, its first record per reference) its `kind`, `scheme` (a text's native numbering; otherwise the scheme of its records' references) and citation: `cite.c` the citation, `cite.by` attribution labels in full, `cite.w` witness sigla names.
- In `passage`, `req` lists each source's requested verses as `[native label, reader correspondence, unit key]`: correspondence `null` means the identical reader verse, `[]` none, and a word range marks a partial verse; the unit key names the context block in `units`, `null` where no literary unit is recorded. All other records are context.
- `gaps` lists the parts of the request a source does not hold; `part` the reader verses of which it holds only some contributions, naming those missing.
- `view` marks context given in the text view, which omits only the word analysis.
- Record fields: verse `r`; words `w` with surface text `t`, lemma `lem`, identifiers `l`, morphology `m`, and gloss `g` where the source retains one; witness sigla `w`; variants `v`; alternative analyses `a`; reconstruction `rc`; notes `n` with types `src`, `abs` (known absence), `ed` and `cor`; headings `k: "h"` and trailing matter `k: "t"`; superscription extent `sup`; witness references `wr`; enrichments `e` with their `by`. Other fields belong to one source and are evidence too.
- Anything larger than one response arrives as consecutive `slice` items `[i, n]`: join their `t` values in order, continuing with `cursor` until slice `n`. An article or relation repeated within a result appears again only as its `id`. `none` (filtered sources without evidence), `missing` (with its reason) and `gaps` say what was not found.

## Native numbering and maps
Kinds: all

- **A source's own numbering:** `<scheme>:<label>` with the source's `scheme` from `src`, as in `heb-mt:Ps.51.3`.
- Native verses that no text in their scheme holds are read from other texts through the scheme's map, under their own labels: `map` gives each such reader verse with all its native verses, so you see wording beyond the request; `unmapped` lists requested verses with no reader verse. In `links`, `exact: false` marks a record found only through a shared reader verse.

## Related passages and background
Kinds: exegesis, comparison, theme, doctrine, character, tensions

- **Quotations, parallels, commentary and background on a passage:** `links {"ref": "Isa.7.14", "kinds": ["relation"]}`, `kinds` choosing relations, supporting sources (`support`) or aids (`aid`). Follow a reference in a record with `passage` or `links`: a label that names its scheme as given, otherwise `<scheme>:<label>` with the record source's `scheme` from `src`, unqualified when that is `nrsva`.
- **Choose the relations in `sources`:** `step-ot-in-nt` and `bible-quotations` give Old Testament passages (`b`) used in New Testament ones (`a`), also mere allusions; `step-ot-parallels` Old Testament parallels; `openbible-xrefs` thematic links. They are leads: judge by both passages.

## Language aids
Kinds: translation, word-study, exegesis, theme

- **Look up words:** `entries` with keys from the records (`l`, `m`, `lemma:<word>`); `passage` with `keys: true` (and `ns` for one namespace) gives the keys of all words of a verse in batches, one per `entries` call.
- **Name the aids in `sources`;** all together are very long. For a verse the brief `tbesh` or `tbesg` and the morphology `tehmc` or `tegmc` (`subj:morphology` explains their codes and the lexicons' `morph`); for a word in depth `bdb` (Hebrew; `status` shows incomplete entries) or `tflsj` (Greek, mostly classical use). `tipnr` identifies people and places, `uw-tw` explains biblical terms, also by name: `subj:damascus`.
- An article under `strong:H7225` for `strong:H7225G` covers all senses.
- **Follow the grammar of a verse:** `links` with the aid `macula-hebrew` or `macula-greek` gives the clause structure and the words to which pronouns and verbs refer.
- **Compare the Hebrew with its Greek translation:** `links` with `kinds` `relation` and `sources` `catss` aligns their words; it holds no parallel passages.
- **Find other occurrences:** `occurrences {"key": "strong:H1285"}` or a form or lemma. Results give native verse labels and zero-based word positions by chapter, with any variant index. Read the `passage` for the wording and its witnesses.

## Working efficiently and continuation
Kinds: all

Request only what the study needs, combine adjacent verses into one range, choose sources when not comparing, and reuse evidence already in the conversation.

Continuation: when `next` is present and you need the rest, call the same tool with only `cursor`, `work` and `code`. Later responses of the same window do not repeat what was given, except that `passage` gives a source's citation, text header (`req`, `gaps`, `part`) and unit entries again with its first record per reference. The next window, for example the next references or page, gives them all again and may repeat a record. Skip what the study does not need; say what was not read when it matters.

## When evidence is missing or a call fails
Kinds: all

- `guidance`: call `guidance` for the kind of work as the message says, follow it and repeat the call with its code.
- `invalid_input`: correct the call from the message.
- `provider`: repeat the call once; if it fails again, continue with the evidence available and state what could not be read.
- `changed`: the evidence changed during reading; repeat the original request without `cursor`.
- `limit`: stop requesting evidence; tell the reader that Study's daily capacity is reached until 00:00 UTC and which evidence is missing. Do not suggest a plan change.
- `missing`, `none`, `gaps`, `part`: state the gap where it matters, and that a verse in `part` is incomplete in that source. A source or passage not in the collection is not evidence of absence elsewhere. A `not_reader` reference may exist under a source's native numbering; a verse in `unmapped` has no reader verse and was not read.
- Unit key `null`: read the surrounding verses, identify the context unit yourself and say that no literary division is recorded.
- Study unreachable or sign-in refused: say that evidence access is unavailable; do not answer from memory as if from the collection, and label outside knowledge.
