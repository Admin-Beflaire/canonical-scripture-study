/** TBESG adapter: see spec.md in this directory. */
import {lexiconAdapter} from '../../src/readers/step-lexicon.ts';

export const adapter = lexiconAdapter('tbesg', {
  header:
    'eStrong\tdStrong\tuStrong\tGreek\tTransliteration\tMorph\tGloss\tAbbott-Smith lexicon (AS), with gaps occationally filled from edited versions of  Middle LSJ',
  gloss: false,
});
