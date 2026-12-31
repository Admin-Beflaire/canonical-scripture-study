/** TFLSJ adapter: see spec.md in this directory. */
import {lexiconAdapter, otherWord} from '../../src/readers/step-lexicon.ts';
import {repairReferences} from './references.ts';

const BRIEF = 'See `tbesg`.';

export const adapter = lexiconAdapter('tflsj', {
  header:
    'eStrong\tdStrong\tuStrong\tGreek\tTransliteration\tMorph\tGloss\tLSJ Meaning',
  gloss: false,
  inert: ' href="javascript:void(0)"',
  repair: repairReferences,
  leftOut: {
    G0001H: otherWord('ἔα, a form of several verbs', BRIEF),
    G1231: otherWord('διαγίγνομαι', BRIEF),
    G1502: otherWord('εἰκτός', BRIEF),
    G1561: otherWord('δόξα', BRIEF),
    G3108: otherWord('μακαριστέον', BRIEF),
    G3327: otherWord('μεταβάλλω', BRIEF),
    G4549G: otherWord('σαῦλος', BRIEF),
    G4549H: otherWord('σαῦλος', BRIEF),
    G5114: otherWord('τόμος', BRIEF),
    G5305: otherWord('ὕστερον, a noun', 'See `strong:G5306`.'),
    G6213: otherWord('ἄλλαγμα', BRIEF),
    G7464: otherWord('ἐπιπόλαιος', BRIEF),
    G7724: otherWord('ἰού', BRIEF),
    G20194: otherWord('γενέτις', 'See `strong:G6013`.'),
  },
});
