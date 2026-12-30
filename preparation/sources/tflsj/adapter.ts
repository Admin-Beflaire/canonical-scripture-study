/** TFLSJ adapter: see spec.md in this directory. */
import {lexiconAdapter} from '../../src/readers/step-lexicon.ts';

export const adapter = lexiconAdapter('tflsj', {
  header:
    'eStrong\tdStrong\tuStrong\tGreek\tTransliteration\tMorph\tGloss\tLSJ Meaning',
  gloss: false,
  inert: ' href="javascript:void(0)"',
});
