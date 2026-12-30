/** The source modules of `preparation/sources/` (Preparation §2.4), bundled into `run.js`. */
import type {Adapter, SourceJson, SourceModule} from './context.ts';
import {adapter as bdb} from '../sources/bdb/adapter.ts';
import bdbSource from '../sources/bdb/source.json' with {type: 'json'};
import {adapter as bibleQuotations} from '../sources/bible-quotations/adapter.ts';
import bibleQuotationsSource from '../sources/bible-quotations/source.json' with {type: 'json'};
import {adapter as catss} from '../sources/catss/adapter.ts';
import catssSource from '../sources/catss/source.json' with {type: 'json'};
import {adapter as characterStudy} from '../sources/character-study/adapter.ts';
import characterStudySource from '../sources/character-study/source.json' with {type: 'json'};
import {adapter as echoes} from '../sources/echoes/adapter.ts';
import echoesSource from '../sources/echoes/source.json' with {type: 'json'};
import {adapter as echoesNt} from '../sources/echoes-nt/adapter.ts';
import echoesNtSource from '../sources/echoes-nt/source.json' with {type: 'json'};
import {adapter as maculaGreek} from '../sources/macula-greek/adapter.ts';
import maculaGreekSource from '../sources/macula-greek/source.json' with {type: 'json'};
import {adapter as maculaHebrew} from '../sources/macula-hebrew/adapter.ts';
import maculaHebrewSource from '../sources/macula-hebrew/source.json' with {type: 'json'};
import {adapter as nameOrigins} from '../sources/name-origins/adapter.ts';
import nameOriginsSource from '../sources/name-origins/source.json' with {type: 'json'};
import {adapter as openbibleXrefs} from '../sources/openbible-xrefs/adapter.ts';
import openbibleXrefsSource from '../sources/openbible-xrefs/source.json' with {type: 'json'};
import {adapter as quotations} from '../sources/quotations/adapter.ts';
import quotationsSource from '../sources/quotations/source.json' with {type: 'json'};
import {adapter as rahlfs} from '../sources/rahlfs/adapter.ts';
import rahlfsSource from '../sources/rahlfs/source.json' with {type: 'json'};
import {adapter as stepOtInNt} from '../sources/step-ot-in-nt/adapter.ts';
import stepOtInNtSource from '../sources/step-ot-in-nt/source.json' with {type: 'json'};
import {adapter as stepOtParallels} from '../sources/step-ot-parallels/adapter.ts';
import stepOtParallelsSource from '../sources/step-ot-parallels/source.json' with {type: 'json'};
import {adapter as tagnt} from '../sources/tagnt/adapter.ts';
import tagntSource from '../sources/tagnt/source.json' with {type: 'json'};
import {adapter as tahot} from '../sources/tahot/adapter.ts';
import tahotSource from '../sources/tahot/source.json' with {type: 'json'};
import {adapter as tbesg} from '../sources/tbesg/adapter.ts';
import tbesgSource from '../sources/tbesg/source.json' with {type: 'json'};
import {adapter as tbesh} from '../sources/tbesh/adapter.ts';
import tbeshSource from '../sources/tbesh/source.json' with {type: 'json'};
import {adapter as tegmc} from '../sources/tegmc/adapter.ts';
import tegmcSource from '../sources/tegmc/source.json' with {type: 'json'};
import {adapter as tehmc} from '../sources/tehmc/adapter.ts';
import tehmcSource from '../sources/tehmc/source.json' with {type: 'json'};
import {adapter as tflsj} from '../sources/tflsj/adapter.ts';
import tflsjSource from '../sources/tflsj/source.json' with {type: 'json'};
import {adapter as tipnr} from '../sources/tipnr/adapter.ts';
import tipnrSource from '../sources/tipnr/source.json' with {type: 'json'};
import {adapter as uwTn} from '../sources/uw-tn/adapter.ts';
import uwTnSource from '../sources/uw-tn/source.json' with {type: 'json'};
import {adapter as uwTw} from '../sources/uw-tw/adapter.ts';
import uwTwSource from '../sources/uw-tw/source.json' with {type: 'json'};
import {adapter as josephus} from '../sources/josephus/adapter.ts';
import josephusSource from '../sources/josephus/source.json' with {type: 'json'};
import {adapter as tyndaleDictionary} from '../sources/tyndale-dictionary/adapter.ts';
import tyndaleDictionarySource from '../sources/tyndale-dictionary/source.json' with {type: 'json'};
import {adapter as tyndaleNotes} from '../sources/tyndale-notes/adapter.ts';
import tyndaleNotesSource from '../sources/tyndale-notes/source.json' with {type: 'json'};
import {adapter as ubsHebrew} from '../sources/ubs-hebrew/adapter.ts';
import ubsHebrewSource from '../sources/ubs-hebrew/source.json' with {type: 'json'};
import {adapter as ubsRealia} from '../sources/ubs-realia/adapter.ts';
import ubsRealiaSource from '../sources/ubs-realia/source.json' with {type: 'json'};

const modules: [unknown, Adapter][] = [
  [bdbSource, bdb],
  [bibleQuotationsSource, bibleQuotations],
  [catssSource, catss],
  [characterStudySource, characterStudy],
  [echoesSource, echoes],
  [echoesNtSource, echoesNt],
  [maculaGreekSource, maculaGreek],
  [maculaHebrewSource, maculaHebrew],
  [nameOriginsSource, nameOrigins],
  [openbibleXrefsSource, openbibleXrefs],
  [quotationsSource, quotations],
  [rahlfsSource, rahlfs],
  [stepOtInNtSource, stepOtInNt],
  [stepOtParallelsSource, stepOtParallels],
  [tagntSource, tagnt],
  [tahotSource, tahot],
  [tbesgSource, tbesg],
  [tbeshSource, tbesh],
  [tegmcSource, tegmc],
  [tehmcSource, tehmc],
  [tflsjSource, tflsj],
  [tipnrSource, tipnr],
  [uwTnSource, uwTn],
  [uwTwSource, uwTw],
  [josephusSource, josephus],
  [tyndaleDictionarySource, tyndaleDictionary],
  [tyndaleNotesSource, tyndaleNotes],
  [ubsHebrewSource, ubsHebrew],
  [ubsRealiaSource, ubsRealia],
];

export const MODULES: ReadonlyMap<string, SourceModule> = new Map(
  modules.map(([source, adapter]) => [
    (source as SourceJson).id,
    {source: source as SourceJson, adapter},
  ]),
);
