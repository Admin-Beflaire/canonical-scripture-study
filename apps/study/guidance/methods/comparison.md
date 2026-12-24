# Method: comparison

Use this method when the question compares the witnesses or editions of one passage, or compares distinct passages: parallels, quotations, allusions and related accounts.

## Workflow

Take the steps in this order. Within a step, follow what the evidence raises. Do not call a guide tool again whose guidance you already hold; `guide_reading` is still called for each kind whose code you use. When this method is used only as part of another kind of work, leave out the last step: that kind's last step covers it.

1. **Call `guide_reading`** with the ticket at the end of this result. It gives the code for every evidence call.
2. Where you will interpret a difference, **call `guide_gods_character`,** then read the reference it names, and work in its light from here on.
3. **Call `guide_words`.**
4. **Call `guide_context`.** Read each passage in its world, form, book and story.
5. For witnesses and editions of one passage, follow "Witnesses and editions" below; for distinct passages, "Distinct passages".
6. Where you translate the wording, **call `guide_translation`.**
7. Where witnesses differ, **call `guide_variants`.**
8. Where you interpret a difference, **call `guide_interpretations`.**
9. **Call `guide_presentation`** once, with `work` naming every kind of work the question asked for (here `["comparison"]` and any other), and `translation` if you present a passage as a working translation; then write the answer in the layout.

## Witnesses and editions

1. Read the amalgam with its sigla: `cite.w` names each siglum, and each word gives its witnesses (`w`, or else the verse's `usual.w`) and variants (`v`). Use `detail: "full"` where the comparison needs the analysis.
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
