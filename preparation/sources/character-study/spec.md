# God's Character — preparation specification

Kind `aid`, scheme `nrsva`. The published article is the source; preparation transforms it into one reference for Study, removing what Study does not use and adding approved enrichment. Both inputs belong to one approved version, 0.3, and are bound by SHA-256 pins at registration. The ordinary register, acquire, prepare, check and index path applies.

| Input | Role | Approved SHA-256 |
| --- | --- | --- |
| `gods-character.en.md` | Published manuscript of [What Does the Bible Say About God's Character?](https://what-the-bible-says-about.com/gods-character/) | `6d11983ed15ed90b0a5f51a43114da482fb76c949c23c95e920c53a5a9797fe2` |
| `character-additions.json` | Approved additions | `0ebe645ee0a5adfaf2ac6e3a2b6b36b55ee860fd08f121b4f67652e374a0da1e` |

## Acquisition

`acquire` fetches both inputs from the `main` branch of their repositories. The article's repository is private; its read-only token is sent only to that repository. The additions are the file `character-additions.json` in this directory. Repeating a version reuses its committed inputs. A changed file is refused until the owner approves its new pin, and is then fetched again.

## Transformation

- **Removed:** front matter; the wording of the 17 separately copyrighted ESV quotations, whose reference labels stay; the introduction's pointer to another page of the site.
- **Kept:** the introduction, the 17 attributes and the summary, with their headings, wording, Markdown and references.
- **Added,** each part marked `(added)`: the governing principle before the introduction; after each attribute its interpretive significance and, where there are any, further references. The further references are those of the earlier approved statement 0.2 that the published attribute does not already cover, and those the owner approved with the interpretive significance.

## Record

`art/character-study/reference.ndjson` holds one article, `character:reference`, with the fields `id`, `h`, `b`, `refs` and `by` (MG). `refs` lists every passage cited in the body once, in order of first citation: `s` the printed citation, `n` the NRSVA label or range. Comma-separated and inherited-chapter citations are separate passages; a verse-letter excerpt is the whole verse.

## Check

Preparation fails on a quotation or site-relative link it did not remove, on additions that do not match the published attributes by number, heading and count, and on a reference outside the NRSVA verse list. The check compares the stored article with the article built from the pinned inputs.

## Attribution

`collection/licences/owner-character-study.json` records the owner's authorization for this use; it is not a public licence. Cite the author and the published article.
