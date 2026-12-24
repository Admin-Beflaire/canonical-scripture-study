# Tyndale Open Study Notes — preparation specification

The publisher's XML download, release 1.25. Kind `support`, `refscheme` `nrsva`.

## Retention

Each `item` of the study notes, book introduction summaries, book introductions, theme notes and profiles becomes one article.

- `id`: `note:tyndale-notes/<name>`, with `summary.`, `intro.`, `theme.` or `profile.` before the name of the other four kinds.
- `p`: the passage in `refs`. A full introduction is linked to its first verse only, so that it does not come with every verse of its book.
- `k`: theme notes and profiles, the title as a `subj:` key.
- `h`: the title, or the passage of a study note; `b`: the paragraphs as blocks, headings with `# `; `d`: none.
- `refs`: each distinct verse or range of the body's Bible links.
- `by`: `Tyndale`.

Parts are the books of the study notes and one part for each other kind; a part over 1 MiB continues in `-2`.

## Transformation

A summary ends with the link to the full introduction of the same passage. Inline styling is dropped; a fraction stands apart from its whole number. Book codes are read as in the dictionary; the provider counts fourteen verses in 2 Corinthians 13, whose verses 12–13 and 14 are read as 12 and 13. `p.s` keeps the supplied form.

## Omission

The notes on the download and its contents list.

## Enrichment, references and witnesses

None.

## Check

An unknown or missing file, an item of another layout or a passage outside the verse list fails as `spec`. Compare ordered article IDs, every field and the complete object set with the verified archive; every word of the item's body must stand in the body, unjoined and in order.

## Attribution

Licence, attribution and conditions come from the `tyndale` record of `collection/licences/`; the change note with the publisher's required wording is in `notices`.
