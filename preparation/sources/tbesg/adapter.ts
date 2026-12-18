/** TBESG adapter: see spec.md in this directory. */
import {lexiconAdapter} from '../../src/readers/step-lexicon.ts';

export const adapter = lexiconAdapter(
  'tbesg',
  'eStrong\tdStrong\tuStrong\tGreek\tTransliteration\tMorph\tGloss',
  true,
);
