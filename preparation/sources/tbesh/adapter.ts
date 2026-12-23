/** TBESH adapter: see spec.md in this directory. */
import {lexiconAdapter} from '../../src/readers/step-lexicon.ts';

/** The Meaning column (Abridged BDB, Online Bible) needs separate permission and is omitted. */
export const adapter = lexiconAdapter('tbesh', {
  header:
    'eStrong#\tdStrong\tuStrong\tHebrew\tTransliteration\tMorph\tGloss\tMeaning',
  inert: null,
});
