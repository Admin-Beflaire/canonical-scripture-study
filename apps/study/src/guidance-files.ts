/**
 * The guidance files, bundled as text by the Wrangler `Text` rule. Each topic
 * is imported explicitly, so a topic without a file fails the type check.
 */
import type {Guidance} from './guidance.ts';
import study from '../guidance/study.md';
import tools from '../guidance/tools.md';
import characterUse from '../guidance/character-use.md';
import catss from '../guidance/sources/catss.md';
import maculaGreek from '../guidance/sources/macula-greek.md';
import maculaHebrew from '../guidance/sources/macula-hebrew.md';
import rahlfs from '../guidance/sources/rahlfs.md';
import translation from '../guidance/methods/translation.md';
import wordStudy from '../guidance/methods/word-study.md';
import exegesis from '../guidance/methods/exegesis.md';
import comparison from '../guidance/methods/comparison.md';
import theme from '../guidance/methods/theme.md';
import doctrine from '../guidance/methods/doctrine.md';
import character from '../guidance/methods/character.md';
import tensions from '../guidance/methods/tensions.md';

export const GUIDANCE: Guidance = {
  study,
  tools,
  characterUse,
  translation,
  'word-study': wordStudy,
  exegesis,
  comparison,
  theme,
  doctrine,
  character,
  tensions,
  sources: {
    catss,
    'macula-greek': maculaGreek,
    'macula-hebrew': maculaHebrew,
    rahlfs,
  },
};
