/** TEHMC adapter: see spec.md in this directory. */
import {morphologyAdapter} from '../../src/readers/step-morphology.ts';

export const adapter = morphologyAdapter(
  'tehmc',
  'TEHMC - ',
  'morph-heb',
  true,
);
