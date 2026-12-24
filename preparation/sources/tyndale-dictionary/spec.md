# Tyndale Open Bible Dictionary — preparation specification

The publisher's XML download, release 1.6. Kind `aid`, `refscheme` `nrsva`.

## Retention

Each `item` of `Articles/*.xml` (type `Article`), `Textboxes/Textboxes.xml` and `Charts/Charts.xml` becomes one article.

- `id`: `note:tyndale-dictionary/<name>`; text boxes and charts with `box.` and `chart.` before the name, the provider's names kept.
- `k`: the headword as `subj:` keys in lower case without the provider's `*`: in full, without a qualifier in parentheses, and before the comma of an inverted form (`Paul, the Apostle` also as `subj:paul`).
- `h`: the title.
- `b`: the paragraphs as blocks, headings with `# `, table rows with their cells between `|`.
- `refs`: each distinct verse or range of the body's Bible links.
- `by`: `Tyndale`.

Parts are the letter files and the two other files; a part over 1 MiB continues in `-2`.

## Transformation

A link to another article, text box or chart keeps its words and adds `[[<id>]]`; an included box becomes a line with its link. A link whose target is not among the articles keeps its words only. Inline styling is dropped; a fraction stands apart from its whole number, and the paragraphs of a table cell are separated. The provider's book codes that differ from OSIS are read as the OSIS book, and its fourteenth verse of 2 Corinthians 13 as the thirteenth.

## Omission

The letter contents pages (`DictionaryLetter`), `Maps/` and `Pictures/` (images and their captions), the introduction and the notes on the download.

## Enrichment, references and witnesses

None. A reference outside the verse list, such as to a deuterocanonical book it does not have, keeps its text without `n`.

## Check

A file of the archive that is neither retained nor omitted, or an item of another layout, fails as `spec`. Compare ordered article IDs, every field and the complete object set with the verified archive; every word of the item's body must stand in the body, unjoined and in order.

## Attribution

Licence, attribution and conditions come from the `tyndale` record of `collection/licences/`; the change note with the publisher's required wording is in `notices`.
