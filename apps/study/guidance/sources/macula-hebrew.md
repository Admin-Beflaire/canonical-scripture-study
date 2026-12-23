# Rules for `macula-hebrew`, the clause structure of the Hebrew Bible

`macula-hebrew` analyses the verses of the Westminster Leningrad Codex. Ask it with `links`, `kinds: ["aid"]` and `sources: ["macula-hebrew"]`, for a verse or a short passage.

- `b` is the outline of one sentence; `p` gives its verses. Each line is a part of the clause with its function, and deeper lines belong to the line above them. Where a part has no function, the line names its kind: `clause`, a `group` of a connecting word and what it connects, or a phrase, and `name` for a compound name such as Bethel. A line without a name holds connecting words or the core of the phrase.
- Functions: `s` subject, `v` verb, `o` object, `o2` second object, `p` predicate, `pp` prepositional phrase, `adv` adverbial.
- Square brackets hold words that belong together, and `=` marks an apposition. `nominalized`: a clause used as a noun. `/` joins the parts of one written word.
- `ref` gives each pronoun with the word it refers to, `subj` a verb with a subject that stands elsewhere, and `frame` the participants of a verb: `A0` who acts or is described, `A1` who or what undergoes it, `A2` a further participant, often the receiver. With `AA`, who causes the action, `A0` is the one caused to act or simply what is affected, so not the doer: in Genesis 2:21 God is `AA` and the sleep that He makes fall is `A0`. `3:6!2` is word 2 of verse 3:6, counted within this source. `?`: the source names no word, or its reference does not fit the words of the verse.
- These are analyses, not evidence, and they contain errors: check them against the passage, name MACULA for a decision that matters, and give the other readings where the text allows them. A pronoun of disputed reference has only one answer here.
