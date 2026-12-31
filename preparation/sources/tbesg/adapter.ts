/** TBESG adapter: see spec.md in this directory. */
import {lexiconAdapter, otherWord} from '../../src/readers/step-lexicon.ts';
import type {LeftOut} from '../../src/readers/step-lexicon.ts';

const FULL = 'See `tflsj`.';
const YOU = otherWord('αὐτός', 'See `strong:G4771`.');
/** A text of Mounce's dictionary, which the file uses without naming it there. */
const unnamed = (see: string, keep?: string): LeftOut => ({
  why: `The file gives here a text of another dictionary without naming it; it is left out. ${see}`,
  keep,
});

export const adapter = lexiconAdapter('tbesg', {
  header:
    'eStrong\tdStrong\tuStrong\tGreek\tTransliteration\tMorph\tGloss\tAbbott-Smith lexicon (AS), with gaps occationally filled from edited versions of  Middle LSJ',
  gloss: false,
  repair: body =>
    body
      // The list mark (c) was taken for the abbreviation of `with`.
      .replaceAll('__(with)', '__(c)')
      // The article of ἐκχωρέω has that of ἐκχύννω before it.
      .replace(/^<b>εκ-χ.ννω .*?†<BR \/> (?=ἐκ-χωρ)/su, ''),
  leftOut: {
    G0062: otherWord('ἀγραυλέω', FULL),
    G2600: otherWord('καταβαρύνω', FULL),
    G3426: otherWord('μοιχαλίς', FULL),
    G4844: otherWord('συμπόσιον', FULL),
    G4776: otherWord('περικαθίζω', FULL),
    G4821: otherWord('συμβουλεύω', FULL),
    G4571: YOU,
    G4671: YOU,
    G4675: YOU,
    G5209: YOU,
    G5210: YOU,
    G5213: YOU,
    G0566: unnamed('See `strong:G0568`.'),
    G0680: unnamed('See `strong:G0681`.'),
    G1400: unnamed('See `strong:G1401`.'),
    G1617: unnamed('See `strong:G1619`.'),
    G2444: unnamed('See `strong:G2443` and `strong:G5101`.'),
    G2449: unnamed(
      'See `tflsj`.',
      '<BR> § Judea, Judean, "land of the Judahites"',
    ),
    G3185: unnamed('See `strong:G3187`.'),
    G3397: unnamed('See `strong:G3398`.'),
    G4056: unnamed('See `strong:G4057`.'),
    G4208: unnamed('See `strong:G4206`.'),
    G4386: unnamed('See `strong:G4387`.'),
    G4477: unnamed(
      'See `tipnr`.',
      'A woman living before Israel\'s Monarchy, first mentioned at Jos.2.1; <br> mother of: Boaz (H1162)(?) <BR> § Rahab, "spacious, broad"',
    ),
    G4708: unnamed('See `strong:G4709`.'),
    G5123: unnamed(FULL),
    G5224: unnamed('See `strong:G5225`.'),
    G5305: unnamed('See `strong:G5306`.'),
    G5484: unnamed('See `strong:G5485`.'),
    G9992: unnamed(FULL),
  },
});
