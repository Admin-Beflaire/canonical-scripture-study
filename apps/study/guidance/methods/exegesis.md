# Method: contextual exegesis

Use this method when the question asks what a passage means, how it fits its context, or what its background contributes.

## Workflow

Take the steps in this order. Within a step, follow what the evidence raises. Do not call a guide tool again whose guidance you already hold; `guide_reading` is still called for each kind whose code you use. When this method is used only as part of another kind of work, leave out the last step: that kind's last step covers it.

1. **Call `guide_reading`** with the ticket at the end of this result. It gives the code for every evidence call.
2. **Call `guide_gods_character`,** then read the reference it names, and work in its light from here on.
3. Read the literary unit: `passage {"refs": ["Rom.3.21-26"]}`. Read its entry in `units`: ranges, nested and interrupted units, attributed alternative divisions and links to related blocks, and follow those where they bear on the question.
4. **Call `guide_context`.** Consider purpose, audience and setting. Historical background: supporting sources by passage (`links` with `kinds: ["support"]`) and by subject (`entries {"keys": ["subj:covenant"]}`: lowercase subject keys match exactly; try the headword a reference work would use and follow article links `[[...]]`). Leave what commentaries and notes conclude about the passage until you have your own interpretation.
5. **Call `guide_words`.** Where the meaning turns on a word, form or variant, call `guide_word_study`, `guide_translation` or `guide_comparison`. For every word or construction whose meaning changes the interpretation, work out every sense possible here, what each does to the interpretation, and which you choose and why. When only one is possible here, say why.
6. Where witnesses differ, **call `guide_variants`.**
7. **Call `guide_translation`** and translate by it. For each word that changes the interpretation, the first footnote gives every possible sense.
8. **Call `guide_interpretations`.** Form your own interpretation, then examine the known ones.
9. **Call `guide_presentation`** once, with `work` naming every kind of work the question asked for (here `["exegesis"]` and any other), and `translation` if you present a passage as a working translation; then write the answer in the layout.

## Example

"What does John 3:16 mean?" (each call also carries `work` and `code`; add `sources` with a Greek text's identifier):

1. `passage {"refs": ["John.3.16"]}`: the verse analysed, its block in the text view, its unit key.
2. `passage {"refs": ["John.3.16"], "context": "none", "keys": true, "ns": ["strong"]}`: the verse's keys in batches.
3. `entries {"keys": ["strong:G0025", "strong:G2889"], "sources": ["tbesg"]}` (copy a batch from step 2's `keys`).
4. `links {"ref": "John.3.16", "kinds": ["relation"]}`: related passages.
5. `entries {"keys": ["character:reference"]}`: the reference on God's character, before you interpret, once per conversation.
