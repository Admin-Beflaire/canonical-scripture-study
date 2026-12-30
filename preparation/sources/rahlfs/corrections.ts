/**
 * Corrections of the digital text of Rahlfs: words whose dictionary form,
 * number or parsing belongs to another word, and two damaged words. See
 * spec.md; each kind was read in its verses.
 */
export interface Correction {
  /** The supplied dictionary form. */
  lemma: string;
  /** The word, small letters without accents; every word of the lemma without it. */
  form?: RegExp;
  morphology?: RegExp;
  /** The verses, by label. */
  at?: RegExp;
  /** The values that replace the supplied ones; an empty number is none. */
  to: {
    form?: string;
    lemma?: string;
    strongs?: string;
    morphology?: string;
  };
}

/** Another word that looks the same or nearly so. */
const OTHER_WORDS: Correction[] = [
  {
    // To pray, beside to bind.
    lemma: 'δέω',
    form: /^(?:ε?δεη|δεδεη|δεο(?!ντ)|εδε[εο]|δεεσθ|εδειτο|δειται|δεισθαι)/,
    to: {lemma: 'δέομαι', strongs: 'G1189'},
  },
  {
    lemma: 'δέησις',
    morphology: /^V/,
    to: {lemma: 'δεῖ', strongs: 'G1163'},
  },
  {
    lemma: 'ἀποκάλυψις',
    morphology: /^V/,
    to: {lemma: 'ἀποκαλύπτω', strongs: 'G601'},
  },
  {
    // To deprive, beside to make firm.
    lemma: 'στερεόω',
    form: /^(?:ε?στερη|εστερεσ|εστερουν|στερεισθαι)/,
    to: {lemma: 'στερέω', strongs: 'G9166'},
  },
  {
    // To settle someone, beside to dwell.
    lemma: 'κατοικέω',
    form: /^κατωκισ/,
    to: {lemma: 'κατοικίζω', strongs: 'G6052'},
  },
  {
    // Fruit of the land, beside offspring.
    lemma: 'γέννημα',
    form: /^γενη/,
    to: {lemma: 'γένημα', strongs: 'G6013'},
  },
  {
    lemma: 'ἐνθάδε',
    form: /^ενθεν$/,
    to: {lemma: 'ἔνθεν', strongs: 'G6033'},
  },
  {
    // A stronghold, beside a burden.
    lemma: 'βάρος',
    morphology: /^N\.[A-Z]{2}F$/,
    to: {lemma: 'βᾶρις', strongs: 'G6654'},
  },
  {
    lemma: 'ἐπίσταμαι',
    form: /^επεστησ/,
    to: {lemma: 'ἐφίστημι', strongs: 'G2186'},
  },
  {
    lemma: 'παιδεία',
    form: /^παιδια$/,
    morphology: /N$/,
    to: {lemma: 'παιδίον', strongs: 'G3813'},
  },
  {
    lemma: 'σκευή',
    form: /^σκευη$/,
    morphology: /N$/,
    to: {lemma: 'σκεῦος', strongs: 'G4632'},
  },
  {
    lemma: 'πλήν',
    form: /^πλεον$/,
    to: {lemma: 'πλείων', strongs: 'G4119'},
  },
  {
    lemma: 'συμμαχέω',
    form: /^κατεξηρανεν$/,
    to: {lemma: 'καταξηραίνω', strongs: 'G7883'},
  },
  {
    lemma: 'ἐκδικάζω',
    form: /^(?:εκδικησ|εξεδικησ)/,
    to: {lemma: 'ἐκδικέω', strongs: 'G1556'},
  },
  {
    // Ptolemy the king, beside the city.
    lemma: 'Πτολεμαΐς',
    form: /^πτολεμαι(?:οσ|ον|ου|ω)$/,
    to: {lemma: 'Πτολεμαῖος', strongs: ''},
  },
  {
    lemma: 'μνάομαι',
    to: {lemma: 'μιμνήσκω', strongs: 'G3403'},
  },
  {
    lemma: 'ἐχθρός',
    form: /^εχθρασ?$|^εχθραν$/,
    to: {lemma: 'ἔχθρα', strongs: 'G2189'},
  },
  {
    // Of fire, beside wheat.
    lemma: 'πυρός',
    form: /^πυροσ$/,
    at: /^(?!Exod\.9\.32$)/,
    to: {lemma: 'πῦρ', strongs: 'G4442', morphology: 'N.GSN'},
  },
  {
    lemma: 'κρίνον',
    form: /^κρινων$/,
    to: {lemma: 'κρίνω', strongs: 'G2919', morphology: 'V.PAPNSM'},
  },
  {
    lemma: 'ποῖος',
    form: /^ποιων$/,
    to: {lemma: 'ποιέω', strongs: 'G4160', morphology: 'V.PAPNSM'},
  },
  {
    lemma: 'οὖς',
    form: /^ωσιν$/,
    at: /^(?:1Macc\.10\.24|2Macc\.11\.26|Prov\.23\.16|Isa\.(?:7\.23|10\.20|17\.8))$/,
    to: {lemma: 'εἰμί', strongs: 'G1510', morphology: 'V.PAS3P'},
  },
  {
    lemma: 'περιοχέομαι',
    form: /^περιοχη$/,
    to: {lemma: 'περιοχή', strongs: 'G4042', morphology: 'N.DSF'},
  },
  {
    lemma: 'ἠχώ',
    morphology: /^V/,
    to: {lemma: 'ἠχέω', strongs: 'G2278'},
  },
  {
    lemma: 'ζωοποιέω',
    morphology: /^N/,
    to: {lemma: 'ζωοποίησις', strongs: ''},
  },
  {
    lemma: 'ἀναιρέω',
    morphology: /^N/,
    to: {lemma: 'ἀναίρεσις', strongs: 'G336'},
  },
  {
    lemma: 'γνῶσις',
    morphology: /^V/,
    to: {lemma: 'γινώσκω', strongs: 'G1097'},
  },
  {
    lemma: 'ἀποστερέω',
    form: /^αποστρεφου$/,
    to: {lemma: 'ἀποστρέφω', strongs: 'G654'},
  },
];

/** The right word with the number of another one. */
const NUMBERS: Correction[] = Object.entries({
  παρεμβάλλω: 'G6070',
  καταγράφω: 'G6047',
  ἀμφιβάλλω: 'G6006',
  προπάτωρ: 'G6074',
  δοκιμασία: 'G6020',
  κατευλογέω: 'G6050',
  καταδίκη: 'G6048',
}).map(([lemma, strongs]) => ({lemma, to: {strongs}}));

/** Persons and places of the New Testament that lack its number under their Greek spelling. */
const NAMES: Correction[] = [
  {lemma: 'Ηλιου', at: /^(?:[12]Kgs|2Chr)\./, to: {strongs: 'G2243'}},
  {lemma: 'Ελισαιε', to: {strongs: 'G1666'}},
  {lemma: 'Βαιθλεεμ', to: {strongs: 'G965'}},
  {lemma: 'Ιωσια', to: {strongs: 'G2502'}},
  {lemma: 'Ναιμάν', to: {strongs: 'G3497'}},
  {lemma: 'Ἰσσαχάρ', to: {strongs: 'G2466'}},
  {lemma: 'Ἑμμώρ', to: {strongs: 'G1697'}},
  {lemma: 'Σαρα', at: /^Gen\./, to: {strongs: 'G4564'}},
];

export const CORRECTIONS: readonly Correction[] = [
  {lemma: 'θάπτω', form: /^παρεξ$/, to: {form: 'ἐτάφη'}},
  ...OTHER_WORDS,
  ...NUMBERS,
  ...NAMES,
];

/** Editorial notes on verses, by label. */
export const NOTES: Readonly<Record<string, string>> = {
  'Ps.13.3':
    'From “τάφος ἀνεῳγμένος” to the end the words are those of Romans 3:13–18, which joins Ps 5:9; 140:3; 10:7; Isa 59:7–8 and Ps 36:1. The Hebrew of this psalm does not have them. They probably came into the Greek psalm from Romans, and Rahlfs prints them in brackets: no evidence of the older Greek, nor that Paul quotes one psalm here.',
};
