# Name origins — preparation specification

The Hebrew names of the Bible with the words they are built from and the verses where the text gives or explains them. Made by Canonical Scripture Study from Strong's Hebrew dictionary of the Open Scriptures Hebrew Lexicon, TAHOT and TBESG, at the declared commits. Kind `aid`, `refscheme` `nrsva` (no references are projected).

## Retention

Each entry of `HebrewStrong.xml` whose part of speech is a proper name (`n-pr…`) becomes one article when its derivation names another entry or a verse is found for it. So does an entry that is called a plain noun but marked as a name (`xml:lang` `x-pn`), only when a verse is found for it: Ebenezer and Achor. Most others with that mark are no names of a person or place. Nehushtan (2 Kings 18:4) and the well Esek (Genesis 26:20) have no such mark and are admitted by number. Baali (Hosea 2:18) stays out: no verse is found for it, and it is a form of address. Fields: `id` `strong:H####`; `k` the Greek forms of the name; `h` the name; `by` `CSS`; `of`, the entries its `<source>` names, in order (for an entry that is only a name and has a derivation, the words of that name, so that Abram has those of Abiram; not for the common names below, such as Yahweh, Jah and Baal), each with its identifier `k` and its word `w`; `doubt` 1 where the derivation is called probable, uncertain, foreign or the like; `at`, the verses, as `heb-mt:` labels.

Parts are the thousands of the Strong's number.

## The verses

A name is a word that TAHOT tags as one or whose dictionary entry is only a name. A verse of TAHOT counts for a name in it when one of these holds. `name` is H8034, `call` H7121; distances are in written words.

- **Given:** `call` stands at most three words before `name`, and the name one to four words after `name`. It must be the first name after `name`, unless the verse has a word of its origin, it directly follows that first name, whose bearer it renames (Joseph, Genesis 41:45), or shares its origin (Shemer and Samaria, 1 Kings 16:24).
- **Beside:** the name stands within three words before to four after `name`, and the verse has a word of the name's origin.
- **Called:** the name follows `call` within three words, and the verse has a word of its origin.
- **Given up:** the name follows `call` within three words, `call` stands there twice, and another name in that verse ranks as given, beside or called (Naomi and Mara, Ruth 1:20).
- **At a birth:** the name follows `bear` (H3205) within three words, and the verse has `say` (H0559) and a word of its origin (Cain, Genesis 4:1).
- **Played on:** a word of its origin that is no name stands within three words of it and occurs in at most 200 verses (Japheth, Genesis 9:27).

A word of its origin is an entry the name goes back to through any number of derivations, or one derived directly from such an entry. Words too common to show a play on the name (father, brother, uncle, son, God, Yahweh, Baal, be, say and the like) do not count. The ranks, from high to low: given with a word of its origin; given alone, beside, called and given up, which are equal; at a birth; played on. The best verse is kept, and one more of the same rank, in the order of the text.

For Yahweh and Baal the rule is not used, because people call on those names. The verses of Yahweh are set by hand, Exodus 3:14 and 3:15, where God explains it.

The rule finds most of the well-known places. It misses an explanation without any of these signs, and can keep a verse where the name and such a word stand together by chance.

## Omission

- What a word of the origin means. The Lexical Index puts the definitions of different words with one number together ("be loathsome; shew favour"), and Strong's dictionary explains more than the word says; the dictionaries of Study have these words. `LexicalIndex.xml` stays an input, since the edition names it, but nothing is taken from it.
- Strong's explanation of a name: it is a conclusion, and at times not that of the text (Israel, Genesis 32:28; Peleg, Genesis 10:25).
- Names of the New Testament without a Hebrew name in TBESG.

## Check

An entry outside the layout, a duplicate, a file without entries, or inputs without any verse or Greek form fails as `spec`. Every stored field is compared with the values read from the inputs.

## Attribution

`cite.by.CSS` labels each record. Licences and attribution come from the `openscriptures` and `stepbible` records of `collection/licences/`.
