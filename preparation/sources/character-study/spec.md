# God's Character — preparation specification

Kind `aid`, scheme `nrsva`. The two supplied files are one approved version of a valuable source, with both SHA-256 pins required at registration. Use the ordinary register/acquire/prepare/check/index path; neither a network download nor an alternative ingestion path is needed.

| Supplied file | Approved SHA-256 |
| --- | --- |
| `character-reference.json` | `b17f75ab85bb97e4463ec97457ac413be7314885880b1de9c7ee88a1d54f558e` |
| `gods-character.en.md` | `6d11983ed15ed90b0a5f51a43114da482fb76c949c23c95e920c53a5a9797fe2` |

The first input is reference format 1, version 0.3: approved statement 0.2 with all 17 approved interpretive significance paragraphs plus the governing principle. The second is the pinned English manuscript of [What Does the Bible Say About God's Character?](https://what-the-bible-says-about.com/gods-character/). The full canonical-theology treatment is not part of this source.

## Retention and use

- `art/character-study/reference.ndjson`: one `character:reference` article. Preserve the approved statement wording, order and Scripture basis; append each separately approved general interpretive principle to its corresponding attribute, and include the governing principle. Link each attribute to the corresponding study section.
- `art/character-study/study.ndjson`: `character:study` is the titled contents article linking to `character:study/introduction`, `character:study/1` through `character:study/17` and `character:study/summary`. Retain the section headings and author-owned prose, Scripture citations, Markdown and links. Keep the two roles distinct: the reference is the concise governing conclusion check; the study is the supporting exposition, not a substitute for the reference or canonical evidence. Neither article overrides Scripture itself.
- Common article fields, in order: `id`, `h`, `b`, `refs` where present, `by` (MG). Linked identifiers use the existing article retrieval convention. References retain the original printed citation in `s` and validated NRSVA native endpoints in `n`; comma-separated and inherited-chapter citations are separate ranges, verse-letter excerpts retrieve the whole verse.
- Native reference list: validate every projected endpoint against the existing NRSVA verse list. No new reference scheme or runtime contract.

## Omission

Front matter is publication metadata, not article body. Exclude the exact 17 standalone ESV quote text lines, retaining their reference labels and the author's exposition. The source's **Scripture and Translation** notice identifies the ESV licence separately; this owner authorization does not cover reproduction of the ESV quotation wording. No other content is intentionally removed.

## Check

Fail on missing inputs, wrong approved pins (ordinary acquisition and checks), invalid statement structure, unexpected study headings or order, unexpected quotation layout, or unreadable/out-of-inventory references. Compare every ordered article and all retained fields directly against the verified source elements, including preserved record additions. The fixture lifecycle test checks pin rejection, both prepared objects, the 21 article identities, references, omission, and index retrieval.

## Attribution

Use the owner-authorized scope of `collection/licences/owner-character-study.json`; specific CSS use, not a public licence. Cite the published study and owner by name. No live loading or acceptance is implied by preparation.
