# TIPNR — preparation specification

Translators Individualised Proper Names with all References, STEPBible-Data at the declared commit. Kind `aid`, `refscheme` `nrsva`: the file uses the standard English verse numbering.

## Retention

Each record of the sections `PERSON(s)`, `PLACE`, `PLACE+PERSON` and `OTHER` becomes one article for one individual, group, place or other name.

- `id`: `strong:<uStrong>`, the provider's unified number of the individual. The 13 inferred people whose number is `H0000` or `G0000` have `note:<unified name>`. A number of an ordinary word that a compound name only contains is no key and no identifier: `H0376G` ("man") of Tob, `G1212` of Urim, `G5140` ("three") of Three Taverns and `G2117` of Straight; the last two therefore have `note:<unified name>`.
- `k`: the further numbers of the record's `Total` line as `strong:` identifiers, and, where a number of the record is a lettered form of a plain number listed in the adapter as used for that name in the texts, the plain number; the unified name and every name of the `Total` line as `subj:` keys, in lower case.
- `p`: only for a form without a word in the text (`=.`), the verses the provider gives for the implied individual. All other individuals are found from the words of a verse, which carry these numbers.
- `h`: the unified name with its references; `by`: `STEP`.

Source-specific fields, in this order: `type`; then for a person `desc` (the role or tie to another person), `parents`, `siblings`, `partners` and `offspring`; for a place `openbible` (the name in OpenBible.info), `founder`, `people` and `map` (latitude and longitude); for another name `desc`; then `area` (tribe, nation or area), `forms`, `brief` (`@Briefest`, a description in up to three words) and `amb` (the link to the provider's discussion).

Each item of `forms` has `kind`, `name` (only a name other than the unified one), `s` (the numbers and the original form as supplied), `t` (translations) and `refs`.

Parts follow the letter and the thousands of the unified number, records in file order.

## Transformation

- References are grouped: `Gen.14.15; Gen.15.2; 2Sa.8.5; 2Sa.8.6` becomes `Gen.14.15; 15.2; 2Sa.8.5,6`. No reference is dropped or merged, and the check writes them out again.
- The Google Maps link is reduced to its coordinates.
- An alternative name `Abram|Abraham@Gen.11.26-1Pe` is reduced to `Abram`.

## Omission

- `@Brief`, `@Short` and `@Article`: the provider adapted these descriptions from the output of an AI system, so they are not source evidence.
- The summary sentence of each record: it repeats the other fields, and what it adds is not reliable.
- The period at the end of a description (`living at the time of …`): it follows the book that names the person, not the person's time, so that most people of David's reign in 1 Chronicles have the divided kingdom. What then remains of `desc` is left out where it only says man or woman.
- `desc` and `brief` of the type `Supernatural`: they decide what a god, an angel or another being is.
- The description of a group that only guesses a place from its name, marked (?).
- What reading the records showed to be wrong or decided without the text, listed by number with its reason in the adapter (`WRONG`): a name that is not the individual's, or a type, area, place or description. Other records were not read one by one. Immanuel of Isaiah stands in the record of Jesus; whether Isaiah means Him is for the reader of the passage, so that name has an article of its own, `strong:H6005`, with its forms, and that of Matthew 1:23 stays with Jesus.
- The abbreviated references, short names and count of the `Total` line, which repeat the forms, and the second map link, which repeats the coordinates.
- The fillers `>`, `+` and `@`, coordinates without a value, and one festival name in a column that its section does not use; the name is also in the forms. Three column headings left at the end of one record.
- Everything after `EXCLUDED to become Concepts:`, which the provider removed from this work, and the description of the columns.

## Enrichment, references and witnesses

None. The references in `forms` are not projected into `refs`.

## Check

A record outside the layout, other content in a column that its section does not use, an unknown book, a reference in another form or a duplicate identifier fails as `spec`.

Compare ordered article IDs, every retained field and the complete object set directly with the verified records, with the grouped references written out in full. Check preserved records at their stored targets.

## Attribution

`cite.by.STEP` labels each record. Licence, attribution and provider notices come from the `stepbible` record of `collection/licences/` (scope `tipnr`); the change note and the meaning of the provider's marks are in `notices`.
