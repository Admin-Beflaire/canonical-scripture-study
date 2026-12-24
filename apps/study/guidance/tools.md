# Study tools

This comes with `guide_reading` for each kind of work, with the parts that kind needs. It is complete for using the tools, also when the core guidance is no longer in your context.

## Always
Kinds: all

- Every evidence call carries `work`, the kind of work it serves, and `code`, the code given for that kind at the end of this result. Never carry a code across a context compaction or summary without this guidance; call the guide tool of the kind and `guide_reading` again.
- For interpretation or theology, read `entries {"keys": ["character:reference"]}` before you form an interpretation, once per conversation, and follow the rules that come with it.

## Passages and results
Kinds: all

- **Sources:** before choosing sources, look in `sources`, once per conversation: `use` says what each is for, and `rules: true` that it has its own rules; with `ids` it adds rights and notices.
- **A passage with its literary context:** `passage` with `refs` such as `John.3.16`, `Rom.3.21-26`, `Ps.23` or `Ps.51.0`, and `sources` to choose texts. Begin with the original-language text; add witnesses and editions when comparing. `context: "none"` when the context is already in the conversation; `detail: "text"` for many passages read for their wording; `detail: "full"` to analyse the context's words or to see every stored field.
- **Source rules:** read them (`guidance` with `sources`, several at once) before you use the source, and again when they are no longer in your context. Results point to them in `rules`.
- `src` gives with a source's first item (in `passage`, its first record per reference) its `kind`, `scheme` (a text's native numbering; otherwise the scheme of its records' references) and citation: `cite.c` the citation, `cite.by` attribution labels in full, `cite.w` witness sigla names.
- In `passage`, `req` lists each source's requested verses as `[native label, reader correspondence, unit key]`: correspondence `null` means the identical reader verse, `[]` none, and a word range marks a partial verse; the unit key names the context block in `units`, `null` where no literary unit is recorded. All other records are context.
- `gaps` lists the parts of the request a source does not hold; `part` the reader verses of which it holds only some contributions, naming those missing.
- Words: short of `detail: "full"`, a verse states once in `usual` the witness sigla `w`, the text `type` and another edition's numbering `ref` that its words share; a word without its own has these. `view` marks verses in the text view, which also omits the word analysis: there a plain string is a word with nothing but its wording and the `usual` values, and an object a word with something more, such as other witnesses, a variant, another spelling or order, or a note.
- Record fields: verse `r`; words `w` with surface text `t`, lemma `lem`, identifiers `l`, morphology `m`, and gloss `g` where the source retains one; witness sigla `w`; variants `v`; alternative analyses `a`; reconstruction `rc`; notes `n` with types `src`, `abs` (known absence), `ed` and `cor`; headings `k: "h"` and trailing matter `k: "t"`; superscription extent `sup`; witness references `wr`; enrichments `e` with their `by`. Other fields belong to one source and are evidence too.
- Anything larger than one response arrives as consecutive `slice` items `[i, n]`: join their `t` values in order, continuing with `cursor` until slice `n`. An article or relation repeated within a result appears again only as its `id`. `none` (filtered sources without evidence), `missing` (with its reason) and `gaps` say what was not found.

## Native numbering and maps
Kinds: all

- **A source's own numbering:** `<scheme>:<label>` with the source's `scheme` from `src`, as in `heb-mt:Ps.51.3`.
- Native verses that no text in their scheme holds are read from other texts through the scheme's map, under their own labels: `map` gives each such reader verse with all its native verses, so you see wording beyond the request; `unmapped` lists requested verses with no reader verse. In `links`, `exact: false` marks a record found only through a shared reader verse.

## Related passages and background
Kinds: exegesis, comparison, theme, doctrine, character, tensions

- **Quotations, parallels, commentary and background on a passage:** `links {"ref": "Isa.7.14", "kinds": ["relation"]}`, `kinds` choosing relations, supporting sources (`support`) or aids (`aid`). Follow a reference in a record with `passage` or `links`: a label that names its scheme as given, otherwise `<scheme>:<label>` with the record source's `scheme` from `src`, unqualified when that is `nrsva`.
- **Relations** are attributed claims: judge them by both passages.

## Language aids
Kinds: translation, word-study, exegesis, theme

- **Look up words:** `entries` with keys from the records (`l`, `m`, `lemma:<word>`); `passage` with `keys: true` (and `ns` for one namespace) gives the keys of all words of a verse in batches, one per `entries` call.
- **Name the aids in `sources`,** chosen by their `use`; all together are very long.
- An article under `strong:H7225` for `strong:H7225G` covers all senses.
- **Aids on a passage,** such as grammar: `links` with `kinds` `aid` or `relation`, naming them in `sources`.
- **Find other occurrences:** `occurrences {"key": "strong:H1285"}` or a form or lemma. Results give native verse labels and zero-based word positions by chapter, with any variant index. Read the `passage` for the wording and its witnesses.

## Thoroughness and continuation
Kinds: all

Be thorough before fast. Never save calls or time. Depth changes only the length and detail of the answer, never the research or the checks. These avoid repetition and never narrow the research: combine adjacent verses into one range; when you are not comparing sources, name only the ones you need; reuse evidence that is already in the conversation.

Continuation: a result with `next` is not complete. Call the same tool with only `cursor`, `work` and `code` until everything the method requires has been read: the asked passage, the literary unit of every passage the answer rests on, its witnesses and whatever else a step calls for. Only other material may be left unread. Later responses of the same window do not repeat what was given, except that `passage` gives a source's citation, text header (`req`, `gaps`, `part`) and unit entries again with its first record per reference. The next window, for example the next references or page, gives them all again and may repeat a record.

## When evidence is missing or a call fails
Kinds: all

- `guidance`: call the guide tools the message names, follow them and repeat the call with the code.
- `invalid_input`: correct the call from the message.
- `provider`: repeat the call once; if it fails again, continue with the evidence available and state what could not be read.
- `changed`: the evidence changed during reading; repeat the original request without `cursor`.
- `limit`: stop requesting evidence; tell the reader that Study's daily capacity is reached until 00:00 UTC and which evidence is missing. Do not suggest a plan change.
- `missing`, `none`, `gaps`, `part`: state the gap where it matters, and that a verse in `part` is incomplete in that source. A source or passage not in the collection is not evidence of absence elsewhere. A `not_reader` reference may exist under a source's native numbering; a verse in `unmapped` has no reader verse and was not read.
- Unit key `null`: read the surrounding verses, identify the context unit yourself and say that no literary division is recorded.
- Study unreachable or sign-in refused: say that evidence access is unavailable and do not answer the question from memory.
- When no passage the answer rests on could be read, say so and give no answer in its place.
