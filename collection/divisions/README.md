# Literary divisions

One units file per division that is too large for a Control task. A `division` step with `file` loads it; `packages/contracts/src/data/literary-units.ts` defines and checks the lines. To change a division, change its file by a reviewed pull request and run the step for the changed books.

| File | Division |
| --- | --- |
| `heb-mt-1.ndjson` | The Hebrew Bible in the numbering of the Masoretic Text: 918 context blocks, their subunits and links |
| `grk-na-1.ndjson` | The Greek New Testament in the numbering of Nestle-Aland: 384 context blocks, their subunits and links |

The blocks, their names and the links are literary judgements of Canonical Scripture Study, made with AI (`CSS-AI`), except names and links that `by` credits to a source. `by` credits the basis of every block, subunit and link. A subunit without a heading of its own has a generic name. Ranges of every source are cut to the block where they pass its limits, and some are approximate; `by` or the name says so.

- **Masoretic paragraphs:** TAHOT, created by www.STEPBible.org based on work at Tyndale House Cambridge, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: the paragraph marks are given as verse ranges.
- **Section headings and their ranges:** Berean Standard Bible, public domain.
- **Greek paragraphs:** SBL Greek New Testament, © 2010 Society of Biblical Literature and Logos Bible Software, https://github.com/Faithlife/SBLGNT, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: only the paragraph limits are used, given as verse ranges.
- **Gospel harmony and structure of the letters:** STEPBible, https://github.com/STEPBible/step, BSD 3-Clause ([notice](STEPBible-step.LICENSE)); the letters after Ware (2010). Changes: ranges and titles are given as subunits and links.
- **Editorial sections:** OpenBible.info, Bible Section Counts, https://www.openbible.info/labs/bible-section-sankeys/, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: selected and mapped to the numbering of the division. No headings of the counted translations are included.
