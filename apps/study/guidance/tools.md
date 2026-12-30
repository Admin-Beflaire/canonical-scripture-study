# Study tools

- Every evidence call carries `code`, given at the end of this result. `guide_gods_character` gives a second code, which opens everything and which an `explanation` needs. After a context compaction or summary, do not carry a code on without this guidance: call `guidance` again.
- A code or a mark does not show that you studied well. The questions of the steps are for you: answer them from the evidence you read, not from what you expect it to say.

## Which tool

- **Study a passage or word:** `study {"kind": "translation", "step": "text", "refs": ["Mark.4.1-9"]}`, then each step it names, with the same `refs`, the `mark` that the last response of the step before gave for them, and `answers`: one short answer for every question of that step, in order. Answers hold findings on the text, nothing about the reader. An `explanation` goes on from the finished translation: `step` "world", the `mark` of the last step of the translation, and the translation itself in `answers`. At `meaning`, `words` names the words the meaning turns on, such as `strong:G4687`, and `books` the books whose verses you want in wording.
- **Read a passage in its unit:** `passage` with `refs` such as `John.3.16`, `Rom.3.21-26`, `Ps.23` or `Ps.51.0`, and `sources` to choose texts. `context: "none"` when the context is already in the conversation: it gives the requested verses alone, and of their units in `units` only name, ranges and linked blocks; `detail: "text"` for many passages read for their wording; `detail: "full"` for the analysis of the context's words and every stored field.
- **Words, forms, names, things:** `entries` with keys from the records (`l`, `m`, `lemma:<word>`), naming the aids in `sources`; `passage` with `keys: true` (and `ns`) gives the keys of a verse in batches. An article under `strong:H7225` for `strong:H7225G` covers all senses.
- **Background on a subject:** `entries {"keys": ["subj:covenant"]}`: lowercase keys that match exactly; try the headword a reference work would use.
- **Where a word or form occurs:** `occurrences {"key": "strong:H1285"}`, a form or a lemma: native verse labels and word positions by chapter, as `[verse, word]` counted from zero, with a third number for a variant. Read the `passage` for the wording and its witnesses.
- **Quotations, parallels, thematic links and aids on a passage:** `links {"ref": "Isa.7.14", "kinds": ["relation"]}`. Follow a reference in a record with `passage`: a label that names its scheme as given, otherwise `<scheme>:<label>` with the record source's `scheme` from `src`, unqualified when that is `nrsva`. Relations are attributed claims: judge them by both passages.
- **What sources there are:** `sources`: `use` says what each is for, `rules: true` that it has its own rules, `credit` its line for Sources; with `ids` also its rights.

## Reading results

- `then` says what comes next. `rules` points to the rules of a source: read them (`guidance` with `sources`, several at once) before you use that source, once per conversation.
- `study` lists in `contents` the groups of evidence of the step. `text`, `quoted`, `sections`, `beside` and `wording` hold `passages` as `passage` gives them; `clauses`, `differences`, `aligned` and `things` hold `links`, each with its record in `rec`; `repeated` gives each content word that returns with its places `at`, in the text's own numbering; the others are lists. A group that is named there but absent, or that stands in `none`, has nothing recorded. `setting` and `meaning` leave out the verses and articles that `text` gave: ask for `text` again when you no longer see them. Articles there are in short, with one `id` or several that share the article: `entries` gives the whole record.
- `src` gives with a source's first item its `kind`, its `scheme` (a text's native numbering; otherwise the scheme of its records' references), `credit` and citation: `cite.c` the citation, `cite.by` attribution labels in full, `cite.w` the names of witness sigla.
- `req` lists each source's requested verses as `[native label, reader correspondence, unit key]`: `null` means the identical reader verse, `[]` none, a word range a partial verse. The unit key names the literary unit in `units` or `sections`, `null` where none is recorded. All other records are context.
- In `units`, `r` is in the text's own numbering: read it as `<scheme>:<range>`, such as `heb-mt:Joel.2.18-3.5`; the `refs` of `links` are reader references. Names, limits and links are editorial judgements; the default context says whose.
- A verse states once in `usual` the witness sigla `w`, text `type` and other numbering `ref` that its words share; a word without its own has these. `view` marks verses without word analysis: there a plain string is a word with nothing but its wording and the `usual` values.
- An analysed word is a row: wording, lemma, identifiers separated by spaces, morphology, for some sources a transliteration, and last, in braces, its other fields. In a row an identifier without a scheme is `strong:` and a morphology code `morph-heb:` (Hebrew and Aramaic) or `morph-grk:`: `H0430G` is the key `strong:H0430G`. A word that is not a row names its fields. `tags` stands there only when it adds a sense or name.
- Record fields: verse `r`; words `w` with surface text `t`, lemma `lem`, identifiers `l`, morphology `m`, gloss `g`; witness sigla `w`; variants `v`; alternative analyses `a`; reconstruction `rc`; notes `n` with types `src`, `abs` (known absence), `ed` and `cor` (a proposed correction: the source's wording stays the evidence); headings `k: "h"` and trailing matter `k: "t"`, which are not text; superscription extent `sup`, which is text; witness references `wr`; enrichments `e` with their `by`. Other fields belong to one source and are evidence too.
- `gaps` lists the requested verses a source does not hold, `part` those of which it holds only a part, with what is missing.
- A source's own numbering: `<scheme>:<label>`, as in `heb-mt:Ps.51.3`. Native verses that no text in their scheme holds are read from other texts: `map` gives each such reader verse with all its native verses, `unmapped` the requested verses with no reader verse. `exact: false` marks a record found only through a shared reader verse.
- An item too large for one response arrives as `slice` items `[i, n]`: join their `t` values in order. An article or relation repeated within a result appears again only as its `id`.
- A result with `next` is not complete: call the same tool with only `cursor` and `code` until you have read everything the study needs, the whole unit included.
- Combine adjacent verses into one range, and reuse evidence that is still in the conversation.
- `known` keeps out what you still have in the conversation: name the sources whose `src` entry you have, and in `study` also `"step"` when you have the whole text of that step. Those sources then come without `credit` and `cite`, that step with its questions only. Never name what you no longer see; `sources` gives a credit again.

## When evidence is missing or a call fails

- `guidance`: call the tool the message names, follow it and repeat the call with the code.
- `invalid_input`: correct the call from the message.
- `provider`: repeat the call once; if it fails again, go on with the evidence available and say what could not be read.
- `changed`: repeat the original request without `cursor`.
- `limit`: stop requesting evidence; tell the reader that Study's daily capacity is reached until 00:00 UTC and which evidence is missing. Do not suggest a plan change.
- `missing`, `none`, `gaps`, `part`: say so where it matters. What is not in the collection is not evidence of absence elsewhere. A `not_reader` reference may exist under a source's native numbering.
- God's character unavailable: say so, go by what Scripture reveals, and call that your own judgment.
- Study unreachable or sign-in refused: say that evidence access is unavailable and do not answer from memory. When no passage the answer rests on could be read, give no answer in its place.
