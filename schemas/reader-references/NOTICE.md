# NRSVA reader numbering provenance

`nrsva-1.json` adapts the chapter and last-verse counts in
[CrossWire JSword](https://github.com/crosswire/jsword/tree/a2c51f3c3a55416f3c991a67ef3d635c7ee55330/src/main/java/org/crosswire/jsword/versification),
revision `a2c51f3c3a55416f3c991a67ef3d635c7ee55330`. The pinned
`SystemNRSVA` inventory uses the NT order from `SystemDefault` and counts
from `SystemNRSV`. The data are reference metadata, with no translated
wording or editorial headings.

CrossWire Bible Society, © 2012–2016. The adapted reference inventory is
distributed under the GNU Lesser General Public License, version 2.1 or later.
See [the licence](LICENSE.LGPL-2.1).

The project assigns Psalm 151 its own `Ps151` book ID and expresses the Letter
of Jeremiah as `EpJer` chapter 1, using the counts for CrossWire's `AddPs` and
Baruch chapter 6 respectively. This matches the separate entries in the
[publisher's Apocrypha list](https://bibleshelp.cambridge.org/hc/en-gb/articles/17710172930578-Which-Apocryphal-Books-are-included-in-my-Bible-version-translation).
The catalogue identifies Greek Esther separately. Its chapter 11 starts at
verse 2, as checked against the [NRSV Anglicized reference display](https://bible.oremus.org/?ql=504581214).
The final verse of 2 Corinthians 13 is 13, as checked against the
[NRSV Anglicised text](https://www.biblegateway.com/passage/?search=2%20Corinthians%2013%3A11-13&version=NRSVA);
some other English versions number the same closing blessing as verse 14.
Book names and aliases support existing application inputs. Textual presence, continuity, native correspondence and source
coverage require evidence from each prepared source.

## NRSVA reconciliation table

`nrsva-reconciliation-1.json` lists reference labels only, with no wording. Its
rows come from the STEP Bible StandardTable and are checked against TVTMS, both
credited to "STEP Bible" ([www.STEPBible.org](https://www.STEPBible.org)), based on
work at Tyndale House Cambridge, and licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: the labels were
selected, renamed to the reader's `Book.chapter.verse` form and annotated. The
pinned sources are named in the file.
