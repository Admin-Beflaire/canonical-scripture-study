/**
 * The guidance files, bundled as text by the Wrangler `Text` rule. Each topic
 * is imported explicitly, so a topic without a file fails the type check.
 */
import type {Guidance} from './guidance.ts';
import core from '../guidance/core.md';
import reading from '../guidance/reading.md';
import tools from '../guidance/tools.md';
import presentation from '../guidance/presentation.md';
import godsCharacter from '../guidance/gods-character.md';
import variants from '../guidance/variants.md';
import interpretations from '../guidance/interpretations.md';
import context from '../guidance/context.md';
import words from '../guidance/words.md';
import websites from '../guidance/websites.md';
import check from '../guidance/check.md';
import bdb from '../guidance/sources/bdb.md';
import bibleQuotations from '../guidance/sources/bible-quotations.md';
import catss from '../guidance/sources/catss.md';
import josephus from '../guidance/sources/josephus.md';
import maculaGreek from '../guidance/sources/macula-greek.md';
import maculaHebrew from '../guidance/sources/macula-hebrew.md';
import openbibleXrefs from '../guidance/sources/openbible-xrefs.md';
import rahlfs from '../guidance/sources/rahlfs.md';
import stepOtInNt from '../guidance/sources/step-ot-in-nt.md';
import stepOtParallels from '../guidance/sources/step-ot-parallels.md';
import tbesg from '../guidance/sources/tbesg.md';
import tbesh from '../guidance/sources/tbesh.md';
import tegmc from '../guidance/sources/tegmc.md';
import tehmc from '../guidance/sources/tehmc.md';
import tflsj from '../guidance/sources/tflsj.md';
import tipnr from '../guidance/sources/tipnr.md';
import tyndaleDictionary from '../guidance/sources/tyndale-dictionary.md';
import tyndaleNotes from '../guidance/sources/tyndale-notes.md';
import ubsRealia from '../guidance/sources/ubs-realia.md';
import uwTn from '../guidance/sources/uw-tn.md';
import uwTw from '../guidance/sources/uw-tw.md';
import translation from '../guidance/methods/translation.md';
import wordStudy from '../guidance/methods/word-study.md';
import exegesis from '../guidance/methods/exegesis.md';
import comparison from '../guidance/methods/comparison.md';
import theme from '../guidance/methods/theme.md';
import doctrine from '../guidance/methods/doctrine.md';
import character from '../guidance/methods/character.md';
import tensions from '../guidance/methods/tensions.md';
import translationLayout from '../guidance/layouts/translation.md';
import wordStudyLayout from '../guidance/layouts/word-study.md';
import exegesisLayout from '../guidance/layouts/exegesis.md';
import comparisonLayout from '../guidance/layouts/comparison.md';
import themeLayout from '../guidance/layouts/theme.md';
import doctrineLayout from '../guidance/layouts/doctrine.md';
import characterLayout from '../guidance/layouts/character.md';
import tensionsLayout from '../guidance/layouts/tensions.md';

export const GUIDANCE: Guidance = {
  core,
  reading,
  tools,
  presentation,
  godsCharacter,
  variants,
  interpretations,
  context,
  words,
  websites,
  check,
  translation,
  'word-study': wordStudy,
  exegesis,
  comparison,
  theme,
  doctrine,
  character,
  tensions,
  layouts: {
    translation: translationLayout,
    'word-study': wordStudyLayout,
    exegesis: exegesisLayout,
    comparison: comparisonLayout,
    theme: themeLayout,
    doctrine: doctrineLayout,
    character: characterLayout,
    tensions: tensionsLayout,
  },
  sources: {
    bdb,
    'bible-quotations': bibleQuotations,
    catss,
    josephus,
    'macula-greek': maculaGreek,
    'macula-hebrew': maculaHebrew,
    'openbible-xrefs': openbibleXrefs,
    rahlfs,
    'step-ot-in-nt': stepOtInNt,
    'step-ot-parallels': stepOtParallels,
    tbesg,
    tbesh,
    tegmc,
    tehmc,
    tflsj,
    tipnr,
    'tyndale-dictionary': tyndaleDictionary,
    'tyndale-notes': tyndaleNotes,
    'ubs-realia': ubsRealia,
    'uw-tn': uwTn,
    'uw-tw': uwTw,
  },
};
