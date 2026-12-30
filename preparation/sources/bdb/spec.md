# BDB — preparation specification

Brown-Driver-Briggs from the Open Scriptures Hebrew Lexicon at the declared commit, with its Lexical Index. Kind `aid`, `refscheme` `nrsva` (no references are projected). It serves only the words that `ubs-hebrew` does not cover.

## Retention

Each `<entry>` of `BrownDriverBriggs.xml` that an index entry names under one of 135 Strong's numbers becomes one article, with those index entries. At the pinned commits the numbers are, of the words of TAHOT: 42 without an article in `ubs-hebrew`, the suffixes and six names and titles left out; and 93 with one that names at most half of the verses the word stands in, in Hebrew numbering, because the article is about another word of that number, places the word elsewhere or has no meanings. The adapter lists them. Common fields: `id` `bdb:<entry id>`; `k` described below; `h` the first Hebrew word of the entry; `b` the entry with its markup; `by` `OSHL`. Source-specific fields, in this order: the entry attributes `type`, `mod`, `cite` and `form`; `page` and `status` from the closing `<status>` element; `ix`, the entries of the Lexical Index that name this entry.

Each `ix` item has `w`, `tr`, `pos`, `def`, `strong`, `aug`, `twot`, `root` and `type` as supplied (`xlit` is `tr`).

Parts follow the `<part>` elements: `a`–`w` Hebrew, `xa`–`xw` Aramaic, entries in file order.

## Keys

- `strong:H####` for the `strong` number of an index entry. With an `aug` letter also `strong:H####<LETTER>`, the form of STEP's texts and lexicons. At the pinned commits STEP has every such number; for ten of them its division of the word differs slightly.
- `lemma:` for the headword of the entry and of its index entries.

The letters that the index gives in place of a number for prefixes have no key; the prefix is found by its lemma.

## Transformation

- White space in the body is reduced to single spaces: the line breaks and indentation of the file carry no meaning.

## Omission

- All other entries: most give no verses and incomplete text, and longer ones divide the biblical books by the source theories of their time.
- The related entries of `<etym>`: `ubs-hebrew` relates the words.
- The frame of the files: parts, sections, and page marks between entries.
- The index entries without a BDB entry (46), which have no Strong's number either.
- `HebrewStrong.xml` and `AugIndex.xml` are not inputs.

References inside the body (`<ref r="…">`) stay in `b` and are not projected into `refs`. They follow the Hebrew verse numbering, and a few are malformed (`iKgs`, `B,9,9`).

## Enrichment, references and witnesses

None.

## Check

A tag, attribute or text outside the declared layout, an unknown id in the index or a duplicate entry fails as `spec`.

Compare ordered article IDs, every retained field and the complete object set directly with the verified entries. Check preserved records at their stored targets.

## Attribution

`cite.by.OSHL` labels each record. Licence and attribution come from the `openscriptures` record of `collection/licences/`; the change note, the provider's meaning of `status`, `cite` and `form`, and the numbering of the references are in `notices`.
