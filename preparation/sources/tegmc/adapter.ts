/** TEGMC adapter: see spec.md in this directory. */
import {morphologyAdapter} from '../../src/readers/step-morphology.ts';

export const adapter = morphologyAdapter('tegmc', 'TEGMC - ', 'morph-grk');
