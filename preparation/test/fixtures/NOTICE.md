# Fixture sources and changes

Short excerpts of real preparation inputs, used as test fixtures under their licences.

| Fixture | Source | Changes |
| --- | --- | --- |
| `tahot-excerpt.txt` | TAHOT Gen–Deu, STEPBible-Data commit `5de0a47f35f0fc13dfe1430d104e5db8a4285f9c` | The file's first 18 lines (title and licence notice), its column heading and every row of Gen 1:1, 4:8, 31:55 and 32:1; all other lines removed. |
| `tagnt-excerpt.txt` | TAGNT Mat–Jhn, same commit | The first 20 lines, the column heading, every row of John 1:1 and 7:53, and Mark 12:14 words 30–36 with Mark 12:15 words 1–7; all other lines removed. |
| `tbesh-excerpt.txt` | TBESH, same commit | The first 20 lines, the column heading and the H0001 and H0430 entries. The `Meaning` cells (Abridged BDB by Online Bible, which needs Online Bible's permission) are emptied. |
| `tbesg-excerpt.txt` | TBESG, same commit | The first 20 lines, the column heading and the G0746 and G3056 entries, each definition cut to its first 400 characters. |
| `tehmc-excerpt.txt`, `tegmc-excerpt.txt` | TEHMC and TEGMC, same commit | The first 19 lines, the beginning of the introduction to the brief codes with two rows of their table, the heading of the full codes (from TEHMC also the first line of its introduction and the lines on Voice from the section on the elements) and the records of `HR`, `HVqp3ms` and `HNcfsa`, and of `N-NSM`, `N-DSF`, `PREP`, `V-PMO-1S` (with the `V-PMO-3P` table that follows it) and `CONJ`; from TEGMC also one line of its closing list. |
| `tflsj-excerpt.txt`, `tflsj-extra-excerpt.txt` | TFLSJ 0–5624 and TFLSJ extra, same commit | The first 24 lines, the column heading and the G0026 and G6000 entries, each meaning cut to its first 400 characters. |
| `tipnr-excerpt.txt` | TIPNR, same commit | The first 22 lines, seven records (Abijah of 1Ch.24.10, the father of Lazarus, the first unnamed priest of 1Ki.2.27, Asher, Damascus, Beth-gader and Purim), one line that describes the columns of a place, and the heading of the closing list with its first line. The `@Brief`, `@Short` and `@Article` lines are cut to their first 60 characters. |
| `bdb-excerpt.xml`, `lexical-index-excerpt.xml` | Open Scriptures HebrewLexicon commit `21c9add13bc727d3a951361778e97e3ff7afd1ce` (`BrownDriverBriggs.xml`, `LexicalIndex.xml`) | The BDB entries `b.cw.aa`–`b.cw.ac`, `e.ax.aa`, `e.az.aa`, `a.dh.aa`, `a.cz.aa` and `xa.ac.ae` with their index entries and `bga`, with the opening and closing tags; all other entries removed, and the related entries of all but the first three. |
| `hebrew-strong-excerpt.xml`, `names-index-excerpt.xml` | The same HebrewLexicon commit (`HebrewStrong.xml`, `LexicalIndex.xml`) | Nineteen entries of Strong's dictionary, and the index entries for six of their numbers, with the opening and closing tags; all other entries removed. |
| `names-tahot-excerpt.txt`, `names-tbesg-excerpt.txt` | TAHOT Gen–Deu and TBESG, STEPBible-Data commit `5de0a47f35f0fc13dfe1430d104e5db8a4285f9c` | The title, notices and column heading with every row of Genesis 3:20, 4:1, 9:27, 17:5, 32:27 and 32:28 and Exodus 2:10, and the G2474 and G3475 entries, each definition cut to its first 400 characters. |
| `cross-references.zip` | OpenBible.info Bible Cross References, snapshot dated 2026-12-14 | Re-zipped with the header and thirteen rows; the two with zero or fewer votes and the last four come from the snapshot of 2026-12-28. |
| `tn-gen-excerpt.tsv`, `tn-jhn-excerpt.tsv` | Translation Notes, English release v93, commit `bbe78dee31a50730b73b6401733243e554a8402e` (`tn_GEN.tsv`, `tn_JHN.tsv`) | The header and the rows of Genesis `front:intro`, `1:intro` and `1:1`, and of John `1:intro`, `1:1` and `1:40-42`; all other rows removed and each introduction note cut to its first 400 characters. |
| `macula-john-excerpt.xml` | MACULA Greek, SBLGNT lowfat `04-john.xml`, commit `8423afe47b9e8f24b7772e808af45c7159a6fe7e` | The sentences of John 1:1 and 1:3; all other sentences and the attributes that the reader does not use removed, among them all semantic-domain fields. |
| `macula-hebrew-excerpt.zip` | MACULA Hebrew, WLC lowfat `01-Gen-002-lowfat.xml`, commit `47db250bd55d0d8577f2a94fba114ef16c35b23c` | Re-zipped with the sentence of Genesis 2:21; all other sentences and the attributes that the reader does not use removed, among them all semantic-domain fields. |
| `en-tw-excerpt.zip` | Translation Words, English release v93, commit `53753e2288634c04bc3bcdb49c0d7831882cb548` | Re-zipped with the licence, the words `kt/covenant` (one of its story examples), `names/aaron` and `names/bethel`, and the first entry of `config.yaml` without its occurrences. |
| `tyndale-dictionary-excerpt.zip` | Tyndale Open Bible Dictionary, XML release 1.6 | Re-zipped with four paragraphs of the article Aaron, one short article with an inverted headword, two of the text box on Aaron the priest, the heading rows of the Hebrew calendar chart, one letter contents page, an empty maps file and the licence notes. |
| `tyndale-notes-excerpt.zip` | Tyndale Open Study Notes, XML release 1.25 | Re-zipped with the notes on Genesis 1:1–2:3, 2 Corinthians 13:14 and Ezekiel 45:5-6, the first blocks of the introduction and summary of Genesis, of the theme note on creation and of the profile of Noah, and the licence notes; long paragraphs cut to their first 300 characters. |
| `ubs-fauna-excerpt.xml`, `ubs-flora-excerpt.xml`, `ubs-realia-excerpt.xml` | UBS `ubs-open-license`, commit `cead258c2b143966d9890bbe8e38d375b5fff6a7` | A few entries of each handbook, among them ones with repeated blocks and a word written outside its element, with one reference a word (three for the sickle) and one paragraph a block; all other entries removed. |
| `ubs-hebrew-excerpt.json` | UBS `ubs-open-license`, commit `ae778ce1aa50057a0c78294e508e2e0cdae96073` (`UBSHebrewDic-v0.9.4-en.JSON`) | Ten entries; all other entries, the notes and every empty field removed. |
| `josephus-ant-eng-excerpt.xml`, `josephus-ant-grc-excerpt.xml` | Perseus `canonical-greekLit`, commit `7d430e754771db61a4ae6dc3e79965bf937623e9` (`tlg0526.tlg001`) | The chapter openings and sections 116–120 of Antiquities 18 up to chapter 6, each paragraph cut to its first 120 characters and notes shortened; all other text removed. |

`licences/` holds synthetic provider records under the stems the pilot modules name; their terms are test values, not the providers' terms.

STEPBible data: Data created by www.STEPBible.org based on work at Tyndale House Cambridge (CC BY 4.0), https://STEPBible.github.io/STEPBible-Data.

TFLSJ: Liddell, Scott, Jones, 9th edition; electronic edition Perseus Project, Tufts University; formatted by STEPBible.org. The LSJ content is under CC BY-SA 3.0 US, https://creativecommons.org/licenses/by-sa/3.0/us/; these excerpts are shared under the same licence.

HebrewLexicon: Open Scriptures Hebrew Bible Project, https://github.com/openscriptures/HebrewLexicon, CC BY 4.0, https://creativecommons.org/licenses/by/4.0/.

OpenBible.info Bible Cross References, https://www.openbible.info/labs/cross-references/, CC BY 4.0, https://creativecommons.org/licenses/by/4.0/.

Translation Notes: the original work by unfoldingWord is available from https://www.unfoldingword.org/utn. CC BY-SA 4.0, https://creativecommons.org/licenses/by-sa/4.0/; these excerpts are shared under the same licence.

Translation Words: the original work by unfoldingWord is available from https://www.unfoldingword.org/utw. CC BY-SA 4.0, https://creativecommons.org/licenses/by-sa/4.0/; these excerpts are shared under the same licence.

MACULA Greek Linguistic Datasets, available at https://github.com/Clear-Bible/macula-greek/, and MACULA Hebrew Linguistic Datasets, available at https://github.com/Clear-Bible/macula-hebrew/: © 2022-2024 Biblica, Inc., CC BY 4.0, https://creativecommons.org/licenses/by/4.0/. Greek text: SBL Greek New Testament, © 2010 Society of Biblical Literature and Logos Bible Software, CC BY 4.0. Hebrew syntax: The J. Alan Groves Center for Advanced Biblical Research, CC BY 4.0.

Tyndale Open Bible Dictionary and Tyndale Open Study Notes: adapted excerpts; the original work by Tyndale House Publishers is available for free at http://www.tyndaleopenresources.com. CC BY-SA 4.0, https://creativecommons.org/licenses/by-sa/4.0/; these excerpts are shared under the same licence.

Animals in the Bible © United Bible Societies, 2025. Adapted from: All Creatures Great and Small: Living Things in the Bible, by Edward R. Hope © 2005 United Bible Societies. Plants and Trees in the Bible © United Bible Societies, 2025. Adapted from: Each According to its Kind: Plants and Trees in the Bible, by Robert Koops © 2012 United Bible Societies. Human-made Things in the Bible © United Bible Societies, 2025. Adapted from: The Works of Their Hands: Man-made Things in the Bible, by Ray Pritz © 2009 United Bible Societies. CC BY-SA 4.0, https://creativecommons.org/licenses/by-sa/4.0/; these excerpts are shared under the same licence.

UBS Dictionary of Biblical Hebrew © United Bible Societies, 2023. Adapted from Semantic Dictionary of Biblical Hebrew © 2000-2023 United Bible Societies. CC BY-SA 4.0, https://creativecommons.org/licenses/by-sa/4.0/; the excerpt is shared under the same licence.

Josephus: Perseus Digital Library, https://www.perseus.tufts.edu/, from https://github.com/PerseusDL/canonical-greekLit; CC BY-SA 4.0, https://creativecommons.org/licenses/by-sa/4.0/; these excerpts are shared under the same licence.
