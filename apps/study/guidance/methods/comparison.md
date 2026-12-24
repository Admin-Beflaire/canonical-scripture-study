# Method: comparison

## Tools to call

1. `guide_reading` with the ticket at the end of this result, before any evidence call.
2. `guide_words`, before you translate or explain a word that changes the sense.
3. `guide_translation`, before you translate.
4. `guide_variants`, where witnesses differ.
5. `guide_gods_character` and the reference it names, before you interpret a difference.
6. `guide_presentation` with `work` ["comparison"], just before you write.

Use this method when the question compares the witnesses or editions of one passage, or compares distinct passages: parallels, quotations, allusions and related accounts. The translation method applies to the wording you translate.

## Witnesses and editions of one passage

1. Read the amalgam with its sigla: `cite.w` names each siglum, and each word gives its witnesses (`w`) and variants (`v`). Use `detail: "full"` where the comparison needs the analysis.
2. Read each witness on its own, with its own coverage, also where one source combines witnesses: its wording, order, attribution and the state of each correspondence (exact, partial, reordered, disputed or unknown).
3. Treat each edition as a separate source: read it with `passage` and its `sources`, and keep its own wording and numbering.
4. List the differences, each with its witnesses. Call something an omission only where the evidence attests it within that witness's coverage; otherwise it is a gap. A shared verse number or a cross-reference alone does not show correspondence.
5. Distinguish preserved text, reconstructions (`rc`), editorial matter and recorded absences (notes of type `abs`). An editorial comparison is not a manuscript witness and is not counted as one.
6. Weigh the variants by the variant weighing (`guide_variants`), only where the witness evidence allows it. Cite the evidence for each judgement, and keep a judgement about a whole passage apart from one about a single variant. Assess what each difference means; do not choose silently and do not harmonize.
7. Cite a witness by its label in `wr` and its retrieval reference `<scheme>:<r>`. Use `occurrences` to locate words and check in `passage` which witnesses have them.

## Distinct passages

1. Read each passage in its own context, with its own literary unit.
2. Keep each account's contribution and meaningful differences. Explain how the passages explain one another without forcing them to say the same.
3. For an Old Testament quotation in the New, compare the Hebrew, the Greek witnesses and the New Testament wording, and say which it is closest to and where it differs.
4. Find relations from both ends: `links {"ref": "Matt.1.23", "kinds": ["relation"]}` and the same for the other passage.
5. Recorded relations are attributed claims; assess them. Shared wording alone does not show a relation.

Compare Scripture with Scripture before you consult scholarship.
