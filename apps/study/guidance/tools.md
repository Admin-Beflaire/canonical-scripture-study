# Study tools

This guidance comes with each kind of work you request, with the parts that kind needs. It is complete for using the tools even when the core guidance is no longer in your context.

## Always
Kinds: all

- Every evidence call carries `work`, the kind of work it serves, and `code`, the code given for that kind at the end of this guidance result. Keep a code only together with this guidance; never carry it alone across a context compaction or summary, but request the kind again.
- Keep visibly distinct: each source's and witness's wording; reconstructions, variants and editorial notes; aids and glosses, which are leads, not meanings; supporting sources, which are arguments to examine; and your own translation, interpretation and inference.
- Keep attribution: name a source from `cite` with its native location where it differs, notes and enrichments by their `by` label, a witness by its label in `wr` and its retrieval reference `<scheme>:<r>`. State what you examined and the limitations that matter.
- When the study involves interpretation or theology, read `entries {"keys": ["character:reference"]}` once per conversation and follow the rules that come with it.

## Passages and results
Kinds: all

- **Sources:** `sources` lists the catalogue; with `ids` it adds their rights and notices. Optional, never a prerequisite.
- **A passage with its literary context:** `passage` with `refs` such as `John.3.16`, `Rom.3.21-26`, `Ps.23` or `Ps.51.0`, and `sources` to choose texts. Begin with the original-language text; add witnesses and editions when comparing. `context: "none"` when the context is already in the conversation; `detail: "text"` for many passages read for their wording; `detail: "full"` to analyse the context's words.
- `src` gives with a source's first item (in `passage`, its first record per reference) its `kind`, `scheme` (a text's native numbering; otherwise the scheme of its records' references) and citation: `cite.c` the citation, `cite.by` attribution labels in full, `cite.w` witness sigla names.
- In `passage`, `req` lists each source's requested verses as `[native label, reader correspondence, unit key]`: correspondence `null` means the identical reader verse, `[]` none, and a word range marks a partial verse; the unit key names the context block in `units`, `null` where no literary unit is recorded. All other records are context.
- `gaps` lists the parts of the request a source does not hold; `part` the reader verses of which it holds only some contributions, naming those missing.
- `view` marks context given in the text view, which omits only the word analysis.
- Record fields: verse `r`; words `w` with surface text `t`, lemma `lem`, identifiers `l`, morphology `m`, and gloss `g` where the source retains one; witness sigla `w`; variants `v`; alternative analyses `a`; reconstruction `rc`; notes `n` with types `src`, `abs` (known absence), `ed` and `cor`; headings `k: "h"` and trailing matter `k: "t"`; superscription extent `sup`; witness references `wr`; enrichments `e` with their `by`. Other fields are particular to one source and are evidence as well.
- Anything larger than one response arrives as consecutive `slice` items `[i, n]`: join their `t` values in order, continuing with `cursor` until slice `n`. An article or relation repeated within a result appears again only as its `id`. `none` (filtered sources without evidence), `missing` (with its reason) and `gaps` say what was not found.

## Native numbering and maps
Kinds: all

- **A source's own numbering:** `<scheme>:<label>` with the source's `scheme` from `src`, for example `passage {"refs": ["heb-mt:Ps.51.3"]}`.
- Native verses that no text in their scheme holds are read from other texts through the scheme's map, under their own labels: `map` gives each such reader verse with all its native verses, so wording beyond the request is visible; `unmapped` lists requested verses with no reader verse. In `links`, `exact: false` marks a record found only through a shared reader verse.

## Related passages and background
Kinds: exegesis, comparison, theme, doctrine, character, tensions

- **Quotations, parallels, commentary and background on a passage:** `links {"ref": "Isa.7.14", "kinds": ["relation"]}`, `kinds` choosing relations, supporting sources (`support`) or aids (`aid`). Follow a reference in a record with `passage` or `links`: a label that names its scheme as given, otherwise `<scheme>:<label>` with the record source's `scheme` from `src`, unqualified when that is `nrsva`.

## Language aids
Kinds: translation, word-study, exegesis, theme

- **Lexicon and morphology:** `entries` with keys from the records (`l`, `m`, `lemma:<word>`); for all words of a verse, `passage` with `keys: true` (and `ns` for one namespace) gives the verse's keys in batches, one batch per `entries` call.

- **Find other occurrences:** `occurrences {"key": "strong:H1285"}` or pass a form or lemma. Results group native verse labels and zero-based word positions by chapter, with a variant index when applicable. Read the corresponding `passage` for word and witness evidence.

## The Septuagint
Kinds: all

`rahlfs` is an edited text, not a manuscript.

- Where it prints two texts, a reference returns both, named in `text`. Say which you use.
- A verse in `gaps` may be absent or printed elsewhere, sometimes chapters away (1 Kings 4:20 stands in 2:46). Search its key words with `occurrences` before you call it an omission.
- A `CSS-kaige` note marks a Jewish revision of the older Greek toward the Hebrew. In an operative range, use the alternative text for the older Greek where there is one: the `CSS-Lagarde` reading, the Old Greek beside Theodotion, or the A text of Judges beside the B text. Words that are the same in both then come from the alternative. In a boundary range it is possibly kaige; weigh it.
- Without an alternative, give the kaige wording with its label and say so.
- Kaige agreeing with the Masoretic Text is never independent support for it.
- Lagarde's text is a reconstruction and counts as one edition. A word marked `(?)` is the same word as in Rahlfs, but Lagarde's scan was not checked there. Use it, and say that it is unchecked if a conclusion depends on it.

## Working efficiently and continuation
Kinds: all

Work efficiently: request only what the study needs, combine adjacent verses into one range, choose sources when not comparing, and reuse evidence already in the conversation.

Continuation: when `next` is present and you need the rest, call the same tool with only `cursor`, `work` and `code`. Later responses of a window do not repeat what was given, except that in `passage` a source's citation, text header (`req`, `gaps`, `part`) and unit entries come again with its first record per reference; the next window gives them again and may repeat a record. Skip parts the study does not need and say what was not read when it matters.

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
