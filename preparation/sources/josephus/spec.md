# Josephus — preparation specification

Antiquities, Life, Against Apion and Jewish War in Greek (Niese) and English (Whiston) from the Perseus `canonical-greekLit` repository at the declared commit. Kind `aid`. The works have no Bible reference scheme of their own; `refscheme` is `nrsva` and no record has passages.

## Retention

The unit is a section of the English file, which covers one or more sections of the Greek: it starts at the Greek section of its number and ends before the next one. Each becomes one article.

- `id`: `note:josephus/<work>.<book>.<section>`, `work` `ant`, `life`, `apion` or `war`; the Life has no books.
- `k`: the same identifier form for every further Greek section the article covers, so that any section leads to it.
- `h`: work, book and the range of sections.
- `b`: the English paragraphs, chapter titles as `# ` headings, then each Greek section as `§<number> <text>`. Quotations are marked “…”, editorial deletions of the Greek […].
- `by`: `Perseus`.

Parts are work and book, in the order of the sections.

## Transformation

Line breaks and runs of space are collapsed. One English section of Antiquities 17 carries its chapter number (13) where the Greek section number (339) belongs; the adapter corrects that one by name.

## Omission

Whiston's notes, the Greek summaries at the head of books of the Antiquities (`n="arg"`), milestones of Whiston's chapters and the TEI headers.

## Enrichment, references and witnesses

None. The works' own quotations of Scripture are not marked in the files.

## Check

A division that is not a numbered section, or English sections that do not start the Greek of their book and follow its order, fail as `spec`. Compare ordered article IDs, every field and the complete object set directly with the verified files; the wording of each body is compared with the text of the section elements it covers.

## Attribution

Licence, attribution and conditions come from the `perseus` record of `collection/licences/`; the change notes are in `notices`. The provider asks to be offered any modifications made to its files; the change here is the joining into articles.
