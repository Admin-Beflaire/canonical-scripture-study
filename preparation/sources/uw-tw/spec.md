# Translation Words — preparation specification

Translation Words, English, release v93 at the declared commit, as the repository archive of that commit. Kind `aid`, `refscheme` `nrsva`.

## Retention

Each file `bible/<kt|names|other>/<name>.md` becomes one article.

- `id`: `note:<group>/<name>`, the provider's own path without the extension.
- `k`: `strong:` identifiers of the numbers under `Word Data`, and each comma-separated term of the title as a `subj:` key in lower case, a qualified one such as `Joseph (OT)` also as `subj:joseph`.
- `h`: the title; `b`: the definition and translation suggestions with their Markdown; `by`: `uW`.
- `refs`: one item for each line under `Bible References`, `s` its text and `n` its verse or range in one chapter.

Parts are the three groups, words in the order of their names.

## Transformation

- The provider writes a Greek number with a fifth digit for its own additions (`G08020`). The key has the four digits of the Strong's number. At the pinned commit every number but two, G5910 and H8689, is in STEP's lexicons.
- A link to another word names its article: `[promise](../kt/promise.md)` is `promise [[note:kt/promise]]`. A link to a word the release does not have (221) stays as supplied.
- Spaces at the end of a line are removed.

## Omission

- `Examples from the Bible stories`: sentences of Open Bible Stories, a retelling and not Scripture or an explanation of the word.
- One number without a language letter, in `names/cush`.
- `bible/config.yaml` (the provider's lists of New Testament occurrences), and the files outside `bible/`.

## Enrichment, references and witnesses

None. A reference line has no `n` when it gives no exact verses with a usable link: six lines at the pinned commit, of which three have no link, two add `throughout` and one has an unknown book code.

## Check

An unknown file or section, or a reference that differs from its link or is not in the verse list, fails as `spec`.

Compare ordered article IDs, every retained field and the complete object set directly with the verified files; links and references are compared with the supplied lines. Check preserved records at their stored targets.

## Attribution

`cite.by.uW` labels each record. Licence, attribution and conditions come from the `unfoldingword` record of `collection/licences/` (scope `unfoldingword-tw-v93`). The licence asks that this modified form does not use the provider's trademark; the names here only identify the original work. The change note is in `notices`.
