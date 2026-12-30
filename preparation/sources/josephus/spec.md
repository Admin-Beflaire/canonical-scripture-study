# Josephus — preparation specification

Antiquities, Life, Against Apion and Jewish War in Greek (Niese), with the chapters and chapter titles of the English translation (Whiston), from the Perseus `canonical-greekLit` repository at the declared commit. Kind `aid`. The works have no Bible reference scheme of their own; `refscheme` is `nrsva` and no record has passages.

## Retention

One article for each of Whiston's chapters of the Antiquities and the War, with the preface before chapter 1. The Life and Against Apion have no chapters and are cut at declared sections.

The section numbers of the English file are not the Greek ones in several stretches, so a unit starts only at places that were read against the Greek: every chapter opening, and each declared cut.

- `id`: `note:josephus/<work>.<book>.<section>` of the Greek section the unit starts at, `work` `ant`, `life`, `apion` or `war`; the Life has no books.
- `k`: the same form for every further Greek section, so that any section leads to the article, and `note:josephus/<work>.<book>.ch<chapter>` for a chapter, the form of a citation such as Antiquities 18.5.2. Chapters are counted by position, since some marks in the file repeat or skip.
- `h`: work, book, chapter and the range of sections.
- `b`: each Greek section as `§<number> <text>`. Quotations are marked “…”, editorial deletions of the Greek […].
- `by`: `Perseus`.

For each book with chapter titles, all but those of the Life and Against Apion, one more article stands before its chapters: `id` `note:josephus/<work>.<book>`, and in `b` a paragraph for each chapter with its key, its sections and its titles as the file has them; two chapters, Antiquities 1.5 and 20.12, have none there, and the contents say so.

Parts are work and book, in the order of the sections; a part over 1 MiB continues in `-2`.

## Transformation

Line breaks and runs of space are collapsed. Six chapter starts carry a wrong section number and are corrected by name: Antiquities 8 at 144, 174, 209, 230 and 236 (Greek 150, 176, 212, 236 and 246) and Antiquities 17 at 13 (Greek 339).

## Omission

Whiston's translation, except the titles of his chapters in the contents: the host reads the original and translates it. His notes, the Greek summaries at the head of books of the Antiquities (`n="arg"`), the headings of books, milestones and the TEI headers.

## Enrichment, references and witnesses

None. The works' own quotations of Scripture are not marked in the files.

## Check

A division that is not a numbered section, or chapters or cuts that do not follow the Greek of their book, fail as `spec`. Compare ordered article IDs, every field and the complete object set directly with the verified files; every word of the unit's sections must stand in the body, unjoined and in order. The articles of a book together must also hold exactly the words of its Greek file, read apart from the division into sections, less the omissions above. The check does not show that a chapter's title belongs to its Greek: a new version of the files needs its chapter openings read again.

## Attribution

Licence, attribution and conditions come from the `perseus` record of `collection/licences/`; the citation links the Perseus Digital Library and the source files, and the change notes are in `notices`. The provider requires that all corrections be offered to it: the six corrected chapter starts are to be offered.
