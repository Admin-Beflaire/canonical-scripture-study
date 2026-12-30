# MACULA Greek — preparation specification

Syntax trees of the SBL Greek New Testament with the referents of pronouns and the participants of verbs: the 27 files of `SBLGNT/lowfat/` of `Clear-Bible/macula-greek` at the declared commit. Kind `aid`, `refscheme` `grk-na`. The reader (`src/readers/macula.ts`) and the records (`src/common/syntax.ts`, `src/common/syntax-links.ts`) are shared with `macula-hebrew`.

It adds to TAGNT and the lexicons the structure of clauses and phrases, what pronouns refer to, the subjects of verbs without one, and who does what in a clause.

## Retention

Each sentence becomes one article:

| Field   | Value                                                                                        |
| ------- | -------------------------------------------------------------------------------------------- |
| `id`    | `note:syntax.<first verse>`, with `.2`, `.3` … for further sentences that begin in the verse |
| `p`     | its verse, or the first and last                                                             |
| `b`     | the outline                                                                                  |
| `by`    | `MACULA`                                                                                     |
| `ref`   | `[pronoun, words it refers to …]`                                                            |
| `subj`  | `[verb, words of its subject …]`, where no participant is the same                           |
| `frame` | `[verb, {label: [words]}]`, with the labels `A0`, `A1`, `A2` and `AA2`                       |

Parts are book and chapter of the first verse, in the order of the files.

The outline has a line for each part with a function, and deeper parts are indented. The line begins with the supplied role, or else the kind of group, then the marks `apposition`, `nominalized`, `verbless` and `elided`. A phrase without inner functions stands on one line, with inner groups of several words in brackets and `=` before an apposition. A group that holds only one group is shown as one with it. Words stand in the order of the tree.

## Transformation

Word identifiers become the word with its chapter, verse and supplied word number, and with the book when it is another one. An identifier without a word becomes `?`; `n00000000000` is the source's own sign for an unnamed participant.

- A subject that is also a participant of its verb is given once, as the participant: more than nine in ten of the 16,625 subjects.
- In the letters, Romans to Jude, the source takes "I", "we" and "you" to be people named elsewhere in the letter, up to seven groups for one "us". That is interpretation, so these referents and subjects are left out. "We" that is the subject of its verb in the same sentence stays. A participle, an infinitive, a relative or "one another" has no person of its own: it is left out too when a "we" or "you" has the same people and no "he" or "they" does, in its sentence or in the letter, unless they stand in its own sentence. Some guesses remain, as with "ourselves" in Galatians 2:17.

## Omission

- Lemma, morphology, Strong's numbers, glosses and transliteration: in TAGNT and the lexicons.
- The semantic domains `ln` and `domain`: used in MACULA with permission only.
- Word senses and synonyms: numbers without definitions, and lists computed from translations, as in `macula-hebrew`.
- Adjunct types (such as Time, Place, Manner, Condition): in a separate file, not in the trees. Many are the broad labels `Relation` and `Projection`, and none is defined. The plain ones could be added later.
- Names of the grammar rules, heads, and marks that restate the tree. Five roles that hold an error message (`err_…`).
- The trees of Nestle 1904: the same analysis of another text.

## References

The labels are those of the source; all exist in TAGNT.

## Enrichment and witnesses

None.

## Check

The files are read again. The words of every outline are compared with the words of the source in their order, the lists with the words that carry the attribute (in the letters those of a "he" or "they", which are never left out), and every field with the stored record.

## Attribution

`cite.by.MACULA` labels each record. Licence, attribution and provider conditions come from the `macula` record of `collection/licences/`; the change note is in `notices`.
