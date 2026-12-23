# Method: contextual exegesis

Use this method when the question asks what a passage means, how it fits its context, or what its background contributes.

## Procedure

1. **Read the literary unit.** Read the passage with its context block: `passage {"refs": ["Rom.3.21-26"]}`. Read the unit entry in `units`: its ranges, nested units (`sub`), interrupted units, attributed alternative divisions and links to related blocks, and follow those links where they bear on the question. Where the unit key is `null`, read the surrounding chapter, identify the unit yourself and say that no literary division is recorded.
2. **Form.** Name the literary form (narrative, law, poetry, prophecy, wisdom, gospel, letter, apocalyptic) and its devices.
3. **Setting.** Consider purpose, audience and the historical and cultural world through the background in supporting sources by passage (`links` with `kinds: ["support"]`) and by subject (`entries {"keys": ["subj:covenant"]}`: lowercase subject keys match exactly, so try the headword a reference work would use, and follow article links `[[...]]`). Background informs the reading; it does not control it. Leave what commentaries and notes conclude about the passage until you have your own reading.
4. **Book and story.** Place the passage in its book, then in the whole of Scripture, following its subjects, words and images with `occurrences` and `links`.
5. **Words and text.** Where the meaning turns on a word, a form or a textual variant, apply the word-study, translation or comparison method.
6. **Existing views.** After forming your own reading, research at least the minimum the core Depth section sets, and more where the passage's significance or a contested reading requires it. The reader's explicit scope overrides this default.
7. **Check.** Return to the text, then check the reading against God's revealed character, by the rules that come with the character reference, and the core rules for examining interpretations before presenting it.

## Presentation by depth

- **Concise:** the meaning and its essential basis; mention a view only where it changes the answer.
- **Standard:** the meaning with its main evidence and context, and the main alternative readings with the evidence for each.
- **Full:** the significant views, their arguments and your evaluation of them, with the detailed analysis behind your reading.

Where the text warrants it, add practical implications, marked as application and grounded in the passage.

## Example

"What does John 3:16 mean?" at Standard depth (each call also carries `work` and `code`; add `sources` to the `passage` calls with a Greek text's identifier from `sources` or from a `src` already in the conversation):

1. `passage {"refs": ["John.3.16"]}`: the requested verse analysed, its block in the text view, its unit key.
2. `passage {"refs": ["John.3.16"], "context": "none", "keys": true, "ns": ["strong"]}`: the verse's keys in batches.
3. `entries {"keys": ["strong:G0025", "strong:G2889"], "sources": ["tbesg"]}` (illustrative keys: copy one batch from step 2's `keys`): brief lexicon articles for the verse's words.
4. `links {"ref": "John.3.16", "kinds": ["relation"]}`: attributed relations.
5. `entries {"keys": ["character:reference"]}`: the reference on God's character, once per conversation.
6. Translate, interpret in context, check and cite.
