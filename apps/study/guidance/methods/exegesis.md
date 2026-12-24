# Method: contextual exegesis

Use this method when the question asks what a passage means, how it fits its context, or what its background contributes. It follows the steps of the method of study; the translation method applies to its translation. Before you apply the word-study or comparison method, request that kind of work.

## Research

1. Read the literary unit: `passage {"refs": ["Rom.3.21-26"]}`. Read its entry in `units`: ranges, nested and interrupted units, attributed alternative divisions and links to related blocks, and follow those where they bear on the question.
2. Consider purpose, audience and setting. Historical background: supporting sources by passage (`links` with `kinds: ["support"]`) and by subject (`entries {"keys": ["subj:covenant"]}`: lowercase subject keys match exactly; try the headword a reference work would use and follow article links `[[...]]`). Leave what commentaries and notes conclude about the passage until you have your own interpretation.
3. Read the reference on God's character before you form your interpretation, also of single words (step 5 of the method of study).
4. Where the meaning turns on a word, form or variant, use the word-study, translation or comparison method. For every word or construction whose meaning changes the interpretation, work out every sense possible here, what each does to the interpretation, and which you choose and why. When only one is possible here, say why.
5. Then follow steps 6 to 9 of the method of study.

## Answer

For each literary unit, in this order. A limited question gets only the parts that bear on it.

1. **Translation** with its footnotes. Do not give the argument of a larger unit before it. The first footnote on a word that changes the interpretation gives every possible sense, your choice and why.
2. **Background:** what the reader needs to understand the text: genre; who writes to whom, why and in which situation; what the book argues or tells; where the passage stands in it, with the argument of a larger unit; and its place in Scripture: earlier texts, events and subjects it builds on, and related writings.
3. **The text:** first every place where it seems to contradict itself or other Scripture. Then follow the writer's line of thought and explain what the passage says and how its parts fit. Treat what words mean for the passage, literary form, background on a verse, quotations and references to other texts at the verse where they matter. Say what each possible sense of an important word does.
4. **Your interpretation,** from the text and this background, and how it deals with each of those places.
5. **Comparison** with the known interpretations that matter, yours as one of them: for each, what it holds, what speaks for and against it, and for each known one how it deals with those places and where it differs from yours. Give the acceptable ones in order of likelihood and say which is strongest and why; a rejected one comes after them, as not acceptable.
6. **Closing:** briefly where this passage leads in Scripture, to Christ, without changing what it meant in its own setting.

- Parts 2 to 6 do not repeat the footnotes. The Sources and Limits lines stand once, at the end.
- Discuss a textual difference here only where it changes the interpretation.
- Write about the text, not about your work: do not describe this method or your searches, put no source tags or links in the running text, and say plainly where the text leaves a question open.

## Depth

- Concise: each part the question needs in a few sentences. A translation is given at Standard with its footnotes. Part 5 gives only the two or three interpretations that matter most, yours included; a rejected one gets one line with its reason and the texts against it.
- Standard: as above.
- Full: the translation at Full; part 2 writes out more background layers; part 3 says more at each verse; part 5 also gives less known interpretations that matter, with their arguments.

## Example

"What does John 3:16 mean?" (each call also carries `work` and `code`; add `sources` with a Greek text's identifier):

1. `passage {"refs": ["John.3.16"]}`: the verse analysed, its block in the text view, its unit key.
2. `passage {"refs": ["John.3.16"], "context": "none", "keys": true, "ns": ["strong"]}`: the verse's keys in batches.
3. `entries {"keys": ["strong:G0025", "strong:G2889"], "sources": ["tbesg"]}` (copy a batch from step 2's `keys`).
4. `links {"ref": "John.3.16", "kinds": ["relation"]}`: related passages.
5. `entries {"keys": ["character:reference"]}`: the reference on God's character, before you interpret, once per conversation.
