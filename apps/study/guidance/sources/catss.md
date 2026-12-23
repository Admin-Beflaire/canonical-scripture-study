# Rules for `catss`, the alignment of the Hebrew Bible and the Septuagint

`catss` (CATSS Parallel) aligns the Masoretic Text with the Greek of Rahlfs. It shows which Greek words answer which Hebrew words. Ask it with `links`, `kinds: ["relation"]` and `sources: ["catss"]`.

- One record is one Hebrew verse (`a`) with one Greek verse (`b`). `ev` lists its pairs `[Hebrew, Greek]` in the order of the source. In Sirach, Baruch and Psalm 151, `a` is the Greek verse as well.
- It is an aid, not a witness. The Hebrew is without vowels and the wording may differ slightly from the texts in Study: quote from `passage`.
- `---` in the Greek column: the Greek has nothing for this Hebrew. `--+` in the Hebrew column: the Greek has more than the Hebrew. A record with `---` or `--+` as the `s` of a verse has no counterpart at all; its `n` only repeats a verse.
- `=` in the Hebrew column gives a Hebrew wording that the translator may have read. It is a proposal of the editors, not a reading of a manuscript, and the editors did not aim at completeness. Never infer from its absence that both texts agree. `=;` is drawn from a parallel place, `=:` a proper name, `=v` other vowels, `=r` incomplete, and letters after a dot name exchanged consonants (`.rd` ר for ד).
- `=%` and `=@` are remarks on translation, not another Hebrew text: `=%vap` active made passive, `=%vpa` passive made active, `=%p`, `=%p+` and `=%p-` another, added or left out preposition or particle, `=@` an etymological rendering. `=+` marks a difference in numbers.
- `^`, `~`, `{..^…}` and `^^^` mark another word order; `{...}` or `{...…}` a counterpart that stands elsewhere; `{d}` a double rendering; `{..d…}` one Greek word for several Hebrew words; `{..r…}` a repeated and `{..p…}` an added element; `{t}` a transliterated word; `{!}` an infinitive absolute; `*` Ketiv and `**` Qere, `{*}` and `{**}` with which the Greek agrees; `?` doubt; `''` a long minus or plus; `<…>` the evidence, as a verse or a Qumran scroll; `,,a` Aramaic.
- A number in square brackets, as `[35c]`, is a Greek verse, in double brackets the Hebrew verse. In Sirach a number after a Hebrew word names its manuscripts.
