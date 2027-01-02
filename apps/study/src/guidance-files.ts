/**
 * The guidance files, bundled as text by the Wrangler `Text` rule. Each is
 * imported explicitly, so a step, kind or source without a file fails the type
 * check.
 */
import type {Guidance} from './guidance.ts';
import core from '../guidance/core.md';
import tools from '../guidance/tools.md';
import godsCharacter from '../guidance/gods-character.md';
import points from '../guidance/points.md';
import search from '../guidance/search.md';
import thing from '../guidance/thing.md';
import plan from '../guidance/plan.md';
import check from '../guidance/check.md';
import conclusion from '../guidance/conclusion.md';
import studyFile from '../guidance/study-file.md';
import views from '../guidance/views.md';
import variants from '../guidance/variants.md';
import websites from '../guidance/websites.md';
import presentation from '../guidance/presentation.md';
import textStep from '../guidance/steps/text.md';
import settingStep from '../guidance/steps/setting.md';
import meaningStep from '../guidance/steps/meaning.md';
import scriptureStep from '../guidance/steps/scripture.md';
import worldStep from '../guidance/steps/world.md';
import readingStep from '../guidance/steps/reading.md';
import wholeStep from '../guidance/steps/whole.md';
import concludeStep from '../guidance/steps/conclude.md';
import translationMeaning from '../guidance/steps/translation/meaning.md';
import translationConclude from '../guidance/steps/translation/conclude.md';
import comparisonText from '../guidance/steps/comparison/text.md';
import comparisonConclude from '../guidance/steps/comparison/conclude.md';
import wordText from '../guidance/steps/word/text.md';
import wordMeaning from '../guidance/steps/word/meaning.md';
import wordConclude from '../guidance/steps/word/conclude.md';
import guidedConclude from '../guidance/steps/guided/conclude.md';
import wisdomPurpose from '../guidance/wisdom/purpose.md';
import wisdomHeart from '../guidance/wisdom/heart.md';
import wisdomCases from '../guidance/wisdom/cases.md';
import wisdomTest from '../guidance/wisdom/test.md';
import translationLayout from '../guidance/layouts/translation.md';
import translationCheck from '../guidance/layouts/translation/check.md';
import comparisonLayout from '../guidance/layouts/comparison.md';
import wordLayout from '../guidance/layouts/word.md';
import explanationLayout from '../guidance/layouts/explanation.md';
import worldLesson from '../guidance/layouts/explanation/world.md';
import readingLesson from '../guidance/layouts/explanation/reading.md';
import concludeLesson from '../guidance/layouts/explanation/conclude.md';
import lessonCheck from '../guidance/layouts/explanation/check.md';
import guidedLayout from '../guidance/layouts/guided.md';
import viewsLayout from '../guidance/layouts/views.md';
import dictionaries from '../guidance/types/dictionaries.md';
import bdb from '../guidance/sources/bdb.md';
import catss from '../guidance/sources/catss.md';
import echoes from '../guidance/sources/echoes.md';
import echoesNt from '../guidance/sources/echoes-nt.md';
import josephus from '../guidance/sources/josephus.md';
import maculaGreek from '../guidance/sources/macula-greek.md';
import maculaHebrew from '../guidance/sources/macula-hebrew.md';
import nameOrigins from '../guidance/sources/name-origins.md';
import openbibleXrefs from '../guidance/sources/openbible-xrefs.md';
import quotations from '../guidance/sources/quotations.md';
import rahlfs from '../guidance/sources/rahlfs.md';
import stepOtParallels from '../guidance/sources/step-ot-parallels.md';
import tagnt from '../guidance/sources/tagnt.md';
import tahot from '../guidance/sources/tahot.md';
import tbesg from '../guidance/sources/tbesg.md';
import tegmc from '../guidance/sources/tegmc.md';
import tehmc from '../guidance/sources/tehmc.md';
import tflsj from '../guidance/sources/tflsj.md';
import tipnr from '../guidance/sources/tipnr.md';
import ubsHebrew from '../guidance/sources/ubs-hebrew.md';
import ubsRealia from '../guidance/sources/ubs-realia.md';

export const GUIDANCE: Guidance = {
  core,
  tools,
  godsCharacter,
  points,
  search,
  thing,
  plan,
  check,
  conclusion,
  studyFile,
  views,
  variants,
  websites,
  presentation,
  steps: {
    text: textStep,
    setting: settingStep,
    meaning: meaningStep,
    whole: wholeStep,
    scripture: scriptureStep,
    world: worldStep,
    reading: readingStep,
    conclude: concludeStep,
  },
  own: {
    'translation/meaning': translationMeaning,
    'translation/conclude': translationConclude,
    'comparison/text': comparisonText,
    'comparison/conclude': comparisonConclude,
    'word/text': wordText,
    'word/meaning': wordMeaning,
    'word/conclude': wordConclude,
    'guided/conclude': guidedConclude,
  },
  wisdom: {
    purpose: wisdomPurpose,
    heart: wisdomHeart,
    cases: wisdomCases,
    test: wisdomTest,
  },
  layouts: {
    translation: translationLayout,
    comparison: comparisonLayout,
    word: wordLayout,
    explanation: explanationLayout,
    guided: guidedLayout,
    views: viewsLayout,
  },
  lessons: {
    world: worldLesson,
    reading: readingLesson,
    conclude: concludeLesson,
  },
  lessonCheck,
  translationCheck,
  sources: {
    bdb,
    catss,
    echoes,
    'echoes-nt': echoesNt,
    josephus,
    'macula-greek': maculaGreek,
    'macula-hebrew': maculaHebrew,
    'name-origins': nameOrigins,
    'openbible-xrefs': openbibleXrefs,
    quotations,
    rahlfs,
    'step-ot-parallels': stepOtParallels,
    tagnt,
    tahot,
    tbesg,
    tegmc,
    tehmc,
    tflsj,
    tipnr,
    'ubs-hebrew': ubsHebrew,
    'ubs-realia': ubsRealia,
  },
  dictionaries,
};
