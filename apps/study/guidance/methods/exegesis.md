# Method: contextual exegesis

## Tools to call

1. `guide_reading` with the ticket at the end of this result, before any evidence call.
2. `guide_context`, before you explain or interpret.
3. `guide_words`, before you translate or explain a word that changes the sense.
4. `guide_gods_character` and the reference it names, before you interpret.
5. `guide_translation`, before you translate.
6. `guide_variants`, where witnesses differ.
7. `guide_interpretations`, before you interpret.
8. `guide_presentation` with `work` ["exegesis"], just before you write.

Use this method when the question asks what a passage means, how it fits its context, or what its background contributes. The translation guidance applies to its translation. Before you apply the word-study or comparison method, call its guide tool.

## Research

1. Read the literary unit: `passage {"refs": ["Rom.3.21-26"]}`. Read its entry in `units`: ranges, nested and interrupted units, attributed alternative divisions and links to related blocks, and follow those where they bear on the question.
2. Consider purpose, audience and setting. Historical background: supporting sources by passage (`links` with `kinds: ["support"]`) and by subject (`entries {"keys": ["subj:covenant"]}`: lowercase subject keys match exactly; try the headword a reference work would use and follow article links `[[...]]`). Leave what commentaries and notes conclude about the passage until you have your own interpretation.
3. Where the meaning turns on a word, form or variant, use the word-study, translation or comparison method. For every word or construction whose meaning changes the interpretation, work out every sense possible here, what each does to the interpretation, and which you choose and why. When only one is possible here, say why.
4. Form your own interpretation, then examine the known ones.

## Example

"What does John 3:16 mean?" (each call also carries `work` and `code`; add `sources` with a Greek text's identifier):

1. `passage {"refs": ["John.3.16"]}`: the verse analysed, its block in the text view, its unit key.
2. `passage {"refs": ["John.3.16"], "context": "none", "keys": true, "ns": ["strong"]}`: the verse's keys in batches.
3. `entries {"keys": ["strong:G0025", "strong:G2889"], "sources": ["tbesg"]}` (copy a batch from step 2's `keys`).
4. `links {"ref": "John.3.16", "kinds": ["relation"]}`: related passages.
5. `entries {"keys": ["character:reference"]}`: the reference on God's character, before you interpret, once per conversation.
