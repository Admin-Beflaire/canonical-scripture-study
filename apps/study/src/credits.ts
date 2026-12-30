/**
 * The credits of the sources (Study Guidance §2.8). An answer names each source
 * and its makers in short and links the page with the full credits, CREDITS.md:
 * the name and edition, the provider linked, every licence linked and the
 * change made. The sources' registered rights remain the authority; `sources`
 * with `ids` returns them whole.
 */
const CREDITS_PAGE =
  'https://github.com/Admin-Beflaire/canonical-scripture-study/blob/main/CREDITS.md';

/** What `guide_presentation` says about the end of a Sources line. */
export const creditsEnd = (version: string) =>
  `The Sources line ends with this: [Full credits and licences](${CREDITS_PAGE}) · Study ${version}`;

const STEP =
  'Tyndale House and [STEPBible.org](https://stepbible.github.io/STEPBible-Data/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), reformatted';
const STEP_LISTS =
  'Copyright (c) 2012 [STEPBible](https://github.com/STEPBible/step), [BSD-3-Clause](https://github.com/STEPBible/step/blob/1bf931faaf9284604bf575131267c6becc78ac10/LICENSE.md), reformatted';
const CC_BY =
  '[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), reformatted';

/** The full credits, as CREDITS.md gives them. */
export const FULL_CREDITS: Readonly<Record<string, string>> = {
  tahot: `TAHOT (Hebrew Old Testament), ${STEP}`,
  tagnt: `TAGNT (Greek New Testament), ${STEP}`,
  tbesh: `TBESH (brief Hebrew lexicon), ${STEP}`,
  tbesg: `TBESG (brief Greek lexicon, after Abbott-Smith), ${STEP}`,
  tehmc: `TEHMC (Hebrew morphology codes), ${STEP}`,
  tegmc: `TEGMC (Greek morphology codes), ${STEP}`,
  tipnr: `TIPNR (proper names), ${STEP}`,
  tflsj:
    'TFLSJ (Liddell, Scott and Jones, A Greek-English Lexicon, 9th edition), electronic edition of the [Perseus Project](https://www.perseus.tufts.edu/), Tufts University, [CC BY-SA 3.0 US](https://creativecommons.org/licenses/by-sa/3.0/us/), formatted by ' +
    STEP,
  'step-ot-parallels': `Old Testament parallels, ${STEP_LISTS}, with parallels added by Canonical Scripture Study`,
  echoes: `Echoes in the Hebrew Bible, made by Canonical Scripture Study from TAHOT, ${STEP}`,
  'echoes-nt': `Echoes in the New Testament, made by Canonical Scripture Study from TAGNT, ${STEP}`,
  bdb: `Brown, Driver and Briggs, A Hebrew and English Lexicon of the Old Testament, digital edition of the [Open Scriptures Hebrew Bible Project](https://github.com/openscriptures/HebrewLexicon), ${CC_BY}`,
  rahlfs:
    'Septuaginta, ed. Alfred Rahlfs (1935), text and morphology of [CATSS/CCAT](https://ccat.sas.upenn.edu/), University of Pennsylvania ([user declaration](https://ccat.sas.upenn.edu/gopher/text/religion/biblical/lxxmorph/0-user-declaration.txt)), Eliran Wong ([CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)) and [CenterBLC](https://github.com/CenterBLC/LXX) (Copyright 2021, MIT), with readings of Paul de Lagarde (1883) from [Google Books](https://books.google.com/) (public domain) and [First1KGreek](https://github.com/OpenGreekAndLatin/First1KGreek) ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)) and verse correspondences of [STEPBible.org](https://stepbible.github.io/STEPBible-Data/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), reformatted',
  catss:
    'CATSS Parallel Hebrew-Aramaic and Greek texts, ed. Emanuel Tov, [Center for Computer Analysis of Texts](https://ccat.sas.upenn.edu/), University of Pennsylvania, [user declaration](https://ccat.sas.upenn.edu/gopher/text/religion/biblical/parallel/00.user-declaration.txt), reformatted',
  'name-origins': `Origins of the Hebrew names, made by Canonical Scripture Study from Strong's Hebrew dictionary of the [Open Scriptures Hebrew Bible Project](https://github.com/openscriptures/HebrewLexicon), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), and from TAHOT and TBESG, ${STEP}`,
  'macula-hebrew': `[MACULA Hebrew Linguistic Datasets](https://github.com/Clear-Bible/macula-hebrew/), © 2022-2024 Biblica, Inc., with Westminster Hebrew Syntax without Morphology, © 1991-2018 The J. Alan Groves Center, ${CC_BY}`,
  'macula-greek': `[MACULA Greek Linguistic Datasets](https://github.com/Clear-Bible/macula-greek/), © 2022-2024 Biblica, Inc., with the SBL Greek New Testament, © 2010 Society of Biblical Literature and Logos Bible Software, ${CC_BY}`,
  quotations: `The Old Testament in the New, made by Canonical Scripture Study from the table of Old Testament use in the New, ${STEP_LISTS}, the lists of bible-researcher.com and kalvesmaki.com in Luke Plant's [Bible Quotation Database](https://github.com/spookylukey/bible-quotation-database), [public domain](https://github.com/spookylukey/bible-quotation-database/blob/4ef8a134be76284c7b17f1bfd4f79379c50b3d1a/LICENSE.txt), TAGNT, ${STEP}, and the Septuagint of Rahlfs of [CATSS/CCAT](https://ccat.sas.upenn.edu/) ([user declaration](https://ccat.sas.upenn.edu/gopher/text/religion/biblical/lxxmorph/0-user-declaration.txt)), Eliran Wong ([CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)) and [CenterBLC](https://github.com/CenterBLC/LXX) (Copyright 2021, MIT)`,
  'openbible-xrefs': `[OpenBible.info](https://www.openbible.info/labs/cross-references/), Bible Cross References, ${CC_BY}`,
  josephus:
    'Flavius Josephus, Greek ed. B. Niese, chapter titles W. Whiston, [Perseus Digital Library](https://www.perseus.tufts.edu/) ([source files](https://github.com/PerseusDL/canonical-greekLit)), [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), reformatted',
  'ubs-hebrew':
    'UBS Dictionary of Biblical Hebrew © [United Bible Societies](https://github.com/ubsicap/ubs-open-license), 2023, adapted from Semantic Dictionary of Biblical Hebrew © 2000-2023 United Bible Societies, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), without its notes, reformatted; what is shown of it falls under the same licence',
  'ubs-realia':
    'Animals, Plants and Trees, and Human-made Things in the Bible, © [United Bible Societies](https://github.com/ubsicap/ubs-open-license), 2025, adapted from the handbooks of Edward R. Hope (© 2005), Robert Koops (© 2012) and Ray Pritz (© 2009), [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), reformatted',
  'character-study':
    "Mark Gatzen, [God's Character](https://what-the-bible-says-about.com/gods-character/), used with the author's authorization",
};

/** The credit of a source as an answer names it: the source and its makers. */
export const SOURCE_CREDITS: Readonly<Record<string, string>> = {
  tahot: 'TAHOT (STEP Bible)',
  tagnt: 'TAGNT (STEP Bible)',
  tbesh: 'TBESH (STEP Bible)',
  tbesg: 'TBESG (STEP Bible)',
  tehmc: 'TEHMC (STEP Bible)',
  tegmc: 'TEGMC (STEP Bible)',
  tipnr: 'TIPNR (STEP Bible)',
  tflsj: 'LSJ (Perseus Project, STEP Bible)',
  'step-ot-parallels': 'Old Testament parallels (STEP Bible)',
  echoes: 'Echoes (from TAHOT, STEP Bible)',
  'echoes-nt': 'Echoes in the New Testament (from TAGNT, STEP Bible)',
  bdb: 'BDB (Open Scriptures)',
  rahlfs: 'Septuagint, ed. Rahlfs (CATSS/CCAT, Eliran Wong, CenterBLC)',
  catss: 'CATSS Parallel, ed. Tov (CCAT)',
  'name-origins': 'Name origins (Open Scriptures, STEP Bible)',
  'macula-hebrew': 'MACULA Hebrew (Biblica, Groves Center)',
  'macula-greek': 'MACULA Greek (Biblica)',
  quotations:
    'The Old Testament in the New (STEP Bible, Luke Plant, CATSS/CCAT, Eliran Wong, CenterBLC)',
  'openbible-xrefs': 'Bible Cross References (OpenBible.info)',
  josephus: 'Josephus, ed. Niese (Perseus Digital Library)',
  'ubs-hebrew': 'UBS Dictionary of Biblical Hebrew (United Bible Societies)',
  'ubs-realia':
    'Animals, Plants and Things in the Bible (United Bible Societies)',
  'character-study': "God's Character, {version} (Mark Gatzen)",
};

/** The credit of a source; the version of the character study comes from its `cite`. */
export function creditOf(id: string, cite: string): string | undefined {
  const credit = SOURCE_CREDITS[id];
  if (!credit?.includes('{version}')) return credit;
  const version = cite.match(/version [0-9.]*[0-9]/)?.[0];
  return version
    ? credit.replace('{version}', version)
    : credit.replace(', {version}', '');
}
