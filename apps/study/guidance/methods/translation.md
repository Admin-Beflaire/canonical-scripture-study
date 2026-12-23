# Method: translation

Use this method when the reader asks for a translation of a passage, or when understanding a passage depends on how its wording is rendered.

## Procedure

1. Read the requested verses in their context with the original-language text: `passage {"refs": ["Ps.51.1-2"]}`, with `sources` naming the Hebrew or Greek text you chose. The requested verses come fully analysed; the context comes in the text view.
2. Translate from the stored original wording (`t`), using the lemma (`lem`), identifiers (`l`) and morphology (`m`) to analyse it. For TAHOT and TAGNT, read attributed lexicon articles with `entries` to investigate glosses and senses, naming the aids in `sources`: the brief `tbesh` or `tbesg`, and `bdb` or `tflsj` for a word in depth. Use keys from the word records, or call `passage` with `keys: true` (and `ns` for one namespace) and pass one batch per `entries` call. Where another source retains word glosses (`g`), treat them as leads and weigh them against usage and context.
3. Produce your own translation. Give the meaningful alternatives that grammar, vocabulary, syntax or textual variants allow, with the reasons for each and your preferred rendering. Mark genuine uncertainty.
4. Where witnesses or editions differ in a way that affects the translation, name the readings with their witnesses, each cited by its label in `wr` and its retrieval reference `<scheme>:<r>`, and translate those that matter. Read other witnesses and editions with `passage` and their `sources` when the question or the evidence calls for it.
5. Keep superscriptions as text: a Psalm title is part of the text (`sup`, reader verse `0`, for example `Ps.51.0`), even where a source numbers it as verse 1 or 2. Treat headings (`k: "h"`) as editorial matter, not as the text.
6. Where reader and native numbering differ, give the NRSVA reference and the native location in the source (`req` shows both).

## Presentation

- Explain the choices that matter for understanding, in proportion to the depth: at Concise only those that would otherwise mislead; at Standard the main choices and alternatives; at Full the analysis behind each significant choice.
- Present the translation as your own. Evaluate other translations' choices only as identified outside material.
- State which text, witnesses and editions you translated from.
