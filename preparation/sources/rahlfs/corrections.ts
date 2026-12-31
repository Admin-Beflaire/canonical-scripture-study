/**
 * Proposed corrections of the digital text of Rahlfs: words whose dictionary
 * form, number or parsing belongs to another word, misspelt dictionary forms,
 * and two damaged words. They become `cor` notes; the supplied values stay.
 * See spec.md; the places were read by kind.
 */
export interface Correction {
  /** The supplied dictionary form. */
  lemma: string;
  /** The word, small letters without accents; every word of the lemma without it. */
  form?: RegExp;
  morphology?: RegExp;
  /** The verses, by label. */
  at?: RegExp;
  /** The proposed values; an empty number is none. */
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
    // A stronghold, beside a burden. The dictionary has the number of βᾶρις for a boat only.
    lemma: 'βάρος',
    morphology: /^N\.[A-Z]{2}F$/,
    to: {lemma: 'βᾶρις', strongs: ''},
  },
  {
    // To sit, beside to let down.
    lemma: 'καθίημι',
    form: /^καθησ/,
    to: {lemma: 'κάθημαι', strongs: 'G2521'},
  },
  {
    // To burn, beside to fill.
    lemma: 'ἐμπίπλημι',
    form: /^εμπρησ/,
    to: {lemma: 'ἐμπρήθω', strongs: 'G1714'},
  },
  {
    lemma: 'ἐφίστημι',
    form: /^[εη]πισταμ/,
    to: {lemma: 'ἐπίσταμαι', strongs: 'G1987'},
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
    form: /^κατ[αε]ξηραν/,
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
    at: /^(?:1Macc\.10\.24|2Macc\.11\.26|Prov\.(?:23\.16|34\.26)|Isa\.(?:7\.23|10\.20|17\.8))$/,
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

/** The right word with the number of another one, or without its own. */
const NUMBERS: Correction[] = Object.entries({
  παρεμβάλλω: 'G6070',
  κατοικίζω: 'G6052',
  καταγράφω: 'G6047',
  ἀμφιβάλλω: 'G6006',
  προπάτωρ: 'G6074',
  δοκιμασία: 'G6020',
  κατευλογέω: 'G6050',
  καταδίκη: 'G6048',
}).map(([lemma, strongs]) => ({lemma, to: {strongs}}));

/**
 * The most frequent persons and places of the New Testament that lack its
 * number under their Greek spelling, without namesakes and doubtful places.
 */
const NAMES: Correction[] = [
  // Not Salma, the father of Bethlehem.
  {lemma: 'Σαλωμών', at: /^(?!1Chr\.2\.)/, to: {strongs: 'G4672'}},
  {lemma: 'Ελισαιε', to: {strongs: 'G1666'}},
  {lemma: 'Ἐλεισαῖε', to: {strongs: 'G1666'}},
  {lemma: 'Ηλιου', at: /^(?:[12]Kgs|2Chr)\./, to: {strongs: 'G2243'}},
  // Not the son of Obed-Edom.
  {lemma: 'Ἰσσαχάρ', at: /^(?!1Chr\.26\.5$)/, to: {strongs: 'G2466'}},
  // Not Bethlehem in Zebulun, nor that of Ibzan, which may be the same.
  {
    lemma: 'Βαιθλεεμ',
    at: /^(?!Josh\.19A\.15$|Judg\.12B?\.)/,
    to: {strongs: 'G965'},
  },
  // King Josiah and not his namesakes in 1 Chronicles 4, 11 and 25 or Zechariah 6.
  {lemma: 'Ιωσια', at: /^(?:1Chr\.3|Jer)\./, to: {strongs: 'G2502'}},
  {lemma: 'Ἰωσείας', at: /^Sir\./, to: {strongs: 'G2502'}},
  // Not Serah, the daughter of Asher.
  {lemma: 'Σαρα', at: /^Gen\.1[1-7]\./, to: {strongs: 'G4564'}},
  {lemma: 'Ναιμάν', to: {strongs: 'G3497'}},
  {lemma: 'Ἑμμώρ', to: {strongs: 'G1697'}},
  {lemma: 'Σερούχ', to: {strongs: 'G4562'}},
  {lemma: 'Ιωνα', to: {strongs: 'G2495'}},
];

/** Single words, most of them a verb taken for a noun of the same letters or the reverse. */
const SINGLE: Correction[] = [
  {
    lemma: 'εἴκω',
    form: /^εικων$/,
    to: {lemma: 'εἰκών', strongs: 'G1504', morphology: 'N.NSF'},
  },
  {
    lemma: 'πάροικος',
    form: /^παροικων$/,
    at: /^Judg\.19\.1$/,
    to: {lemma: 'παροικέω', strongs: 'G3939', morphology: 'V.PAPNSM'},
  },
  {
    lemma: 'ὕπαρχος',
    form: /^υπαρχουσιν$/,
    to: {lemma: 'ὑπάρχω', strongs: 'G5225', morphology: 'V.PAPDPN'},
  },
  {
    lemma: 'ἀγαλλιάω',
    form: /^αγαλλιασει$/,
    at: /^Ps\.125\.6$/,
    to: {lemma: 'ἀγαλλίασις', strongs: 'G20', morphology: 'N.DSF'},
  },
  {
    lemma: 'ψεύδομαι',
    form: /^ψευδει$/,
    at: /^Ps\.61\.5$/,
    to: {lemma: 'ψεῦδος', strongs: 'G5579', morphology: 'N.DSN'},
  },
  {
    lemma: 'ψεύδω',
    form: /^ψευδει$/,
    at: /^Sir\.20\.25$/,
    to: {lemma: 'ψεῦδος', strongs: 'G5579', morphology: 'N.DSN'},
  },
  {
    lemma: 'ἀπειλέω',
    form: /^απειλη$/,
    at: /^Isa\.54\.9$/,
    to: {lemma: 'ἀπειλή', strongs: 'G547', morphology: 'N.DSF'},
  },
  {
    lemma: 'τρίβω',
    form: /^τριβοι$/,
    at: /^Tob\.4BA\.19$/,
    to: {lemma: 'τρίβος', strongs: 'G5147', morphology: 'N.NPF'},
  },
  {
    lemma: 'παραδοξάζω',
    form: /^παραδοξον$/,
    to: {lemma: 'παράδοξος', strongs: 'G3861', morphology: 'A.NSN'},
  },
  {lemma: 'πορεία', form: /^πορευσεωσ$/, to: {lemma: 'πόρευσις', strongs: ''}},
  {
    lemma: 'βοάω',
    form: /^βοηθησει$/,
    to: {lemma: 'βοηθέω', strongs: 'G997', morphology: 'V.FAI3S'},
  },
  {
    lemma: 'βοῦς',
    form: /^εβοα$/,
    to: {lemma: 'βοάω', strongs: 'G994', morphology: 'V.IAI3S'},
  },
  {
    lemma: 'γένος',
    form: /^γενεσιν$/,
    to: {lemma: 'γένεσις', strongs: 'G1078', morphology: 'N.ASF'},
  },
  {
    lemma: 'δίψος',
    form: /^διψων$/,
    to: {lemma: 'διψάω', strongs: 'G1372', morphology: 'V.PAPNSM'},
  },
  {
    lemma: 'εἰμί',
    form: /^ωσι$/,
    at: /^Jer\.43\./,
    to: {lemma: 'οὖς', strongs: 'G3775', morphology: 'N.DPN'},
  },
  {
    lemma: 'εἰμί',
    form: /^ειτ᾿$/,
    to: {lemma: 'εἶτα', strongs: 'G1534', morphology: 'D'},
  },
  {
    lemma: 'εἶδος',
    form: /^ηδει$/,
    to: {lemma: 'οἶδα', strongs: '', morphology: 'V.YAI3S'},
  },
  {
    lemma: 'ζήτησις',
    form: /^ζητησει$/,
    to: {lemma: 'ζητέω', strongs: 'G2212', morphology: 'V.FAI3S'},
  },
  {
    lemma: 'ζητέω',
    form: /^ζητω$/,
    at: /^Ezra\.12\.3$/,
    to: {lemma: 'ζάω', strongs: 'G2198'},
  },
  {
    lemma: 'κόσμος',
    form: /^εκοσμου$/,
    to: {lemma: 'κοσμέω', strongs: 'G2885', morphology: 'V.IMI2S'},
  },
  {
    lemma: 'κρίνον',
    form: /^εκρινον$/,
    to: {lemma: 'κρίνω', strongs: 'G2919', morphology: 'V.IAI3P'},
  },
  {
    lemma: 'κράτος',
    form: /^εκρατει$/,
    to: {lemma: 'κρατέω', strongs: 'G2902', morphology: 'V.IAI3S'},
  },
  {
    lemma: 'κύκλος',
    form: /^εκυκλου$/,
    to: {lemma: 'κυκλόω', strongs: 'G2944', morphology: 'V.IAI3S'},
  },
  {
    lemma: 'λύω',
    form: /^ελυτρωσω$/,
    to: {lemma: 'λυτρόω', strongs: 'G3084', morphology: 'V.AMI2S'},
  },
  {lemma: 'νέος', form: /^ενεον$/, to: {lemma: 'ἐννεός', strongs: 'G1769'}},
  {
    lemma: 'ξηρός',
    form: /^εξηραν$/,
    to: {lemma: 'ἐξαίρω', strongs: 'G1808', morphology: 'V.AAI3P'},
  },
  {
    lemma: 'ξηρός',
    form: /^εξηρασ$/,
    to: {lemma: 'ἐξαίρω', strongs: 'G1808', morphology: 'V.AAI2S'},
  },
  {
    lemma: 'οἶδα',
    form: /^ισθι$/,
    at: /^Tob\.4BA\.14$/,
    to: {lemma: 'εἰμί', strongs: 'G1510', morphology: 'V.PAD2S'},
  },
  {
    lemma: 'οἶκος',
    form: /^οικων$/,
    at: /^(?:Tob\.5BA\.17|Ps\.16\.12|Prov\.34\.10)$/,
    to: {lemma: 'οἰκέω', strongs: 'G3611', morphology: 'V.PAPNSM'},
  },
  {
    lemma: 'ὅρος',
    form: /^ορων$/,
    at: /^(?:4Macc\.9\.30|PssSol\.4\.11|Isa\.61\.9)$/,
    to: {lemma: 'ὁράω', strongs: 'G3708', morphology: 'V.PAPNSM'},
  },
  {
    lemma: 'πάγος',
    form: /^επαγου$/,
    to: {lemma: 'ἐπάγω', strongs: 'G1863', morphology: 'V.PMD2S'},
  },
  {lemma: 'παίζω', form: /^επαισαν$/, to: {lemma: 'παίω', strongs: 'G3817'}},
  {lemma: 'παίζω', form: /^επαισασ$/, to: {lemma: 'παίω', strongs: 'G3817'}},
  {lemma: 'παίζω', form: /^επαισα$/, to: {lemma: 'παίω', strongs: 'G3817'}},
  {
    lemma: 'πείθω',
    form: /^επεποθησεν$/,
    to: {lemma: 'ἐπιποθέω', strongs: 'G1971', morphology: 'V.AAI3S'},
  },
  {
    lemma: 'πείθω',
    form: /^επεποθησα$/,
    to: {lemma: 'ἐπιποθέω', strongs: 'G1971', morphology: 'V.AAI1S'},
  },
  {
    lemma: 'ποθέω',
    form: /^επεποθησεν$/,
    to: {lemma: 'ἐπιποθέω', strongs: 'G1971'},
  },
  {
    lemma: 'πένθος',
    form: /^επενθει$/,
    to: {lemma: 'πενθέω', strongs: 'G3996', morphology: 'V.IAI3S'},
  },
  {
    lemma: 'πένθος',
    form: /^πενθων$/,
    at: /^Bel\.1\.40$/,
    to: {lemma: 'πενθέω', strongs: 'G3996', morphology: 'V.PAPNSM'},
  },
  {
    lemma: 'πιστός',
    form: /^επιστου$/,
    to: {lemma: 'πιστόω', strongs: 'G4104', morphology: 'V.IAI3S'},
  },
  {
    lemma: 'πληγή',
    form: /^επληγη$/,
    to: {lemma: 'πλήσσω', strongs: 'G4141', morphology: 'V.API3S'},
  },
  {
    lemma: 'πῦρ',
    form: /^πυρων$/,
    at: /^1Sam\.6\.13$/,
    to: {lemma: 'πυρός', strongs: ''},
  },
  {lemma: 'πῦρ', form: /^πυρασ$/, to: {lemma: 'πυρά', strongs: 'G4443'}},
  {
    lemma: 'ῥέω',
    form: /^ρησεισ$/,
    at: /^Prov\.31\.2$/,
    to: {lemma: 'ῥῆσις', strongs: '', morphology: 'N.APF'},
  },
  {
    lemma: 'σπεῖρα',
    form: /^εσπειραν$/,
    to: {lemma: 'σπείρω', strongs: 'G4687', morphology: 'V.AAI3P'},
  },
  {
    lemma: 'συνετός',
    form: /^συνετε$/,
    to: {lemma: 'συνίημι', strongs: 'G4920', morphology: 'V.AAD2P'},
  },
  {
    lemma: 'ὕψος',
    form: /^υψων$/,
    at: /^Obad\.1\.3$/,
    to: {lemma: 'ὑψόω', strongs: 'G5312', morphology: 'V.PAPNSM'},
  },
  {
    lemma: 'ὕψος',
    form: /^υψοι$/,
    to: {lemma: 'ὑψόω', strongs: 'G5312', morphology: 'V.PAI3S'},
  },
  {
    lemma: 'φορά',
    form: /^εφορα$/,
    to: {lemma: 'ἐπεῖδον', strongs: 'G1896', morphology: 'V.PAI3S'},
  },
  {
    lemma: 'φυγή',
    form: /^φυγασ$/,
    at: /^Prov\.35\.17$/,
    to: {lemma: 'φυγάς', strongs: '', morphology: 'N.NSM'},
  },
  {
    lemma: 'γλυφή',
    form: /^εγλυφην$/,
    to: {lemma: 'γλύφω', strongs: '', morphology: 'V.API1S'},
  },
  {
    lemma: 'ἀδυνατέω',
    form: /^ηδυνηθησαν$/,
    to: {lemma: 'δύναμαι', strongs: 'G1410'},
  },
  {
    lemma: 'αἴρω',
    form: /^ηραν$/,
    at: /^1Macc\.5\.30$/,
    to: {morphology: 'V.AAI3P'},
  },
  {
    lemma: 'ἄξιος',
    form: /^ηξιου$/,
    at: /^2Macc\.12\.24$/,
    to: {lemma: 'ἀξιόω', strongs: 'G515', morphology: 'V.IAI3S'},
  },
  {lemma: 'ἄπαρχος', form: /^επαρχοι$/, to: {lemma: 'ἔπαρχος', strongs: ''}},
  {lemma: 'ἄχος', form: /^ηχουσ$/, to: {lemma: 'ἠχώ', strongs: ''}},
  {
    lemma: 'ἐκβεβηλόω',
    form: /^εκβεβλημενην$/,
    to: {lemma: 'ἐκβάλλω', strongs: 'G1544'},
  },
  {
    lemma: 'ἐκκακέω',
    form: /^εκακωθησαν$/,
    to: {lemma: 'κακόω', strongs: 'G2559'},
  },
  {
    lemma: 'ἐκπίπτω',
    form: /^εμπεσειται$/,
    to: {lemma: 'ἐμπίπτω', strongs: 'G1706'},
  },
  {
    lemma: 'ἔλεος',
    form: /^ελεων$/,
    at: /^Isa\.49\.10$/,
    to: {lemma: 'ἐλεέω', strongs: 'G1653', morphology: 'V.PAPNSM'},
  },
  {
    lemma: 'ἐμός',
    form: /^ημην$/,
    to: {lemma: 'εἰμί', strongs: 'G1510', morphology: 'V.IMI1S'},
  },
  {
    lemma: 'ἐξόζω',
    form: /^εξωσθησαν$/,
    to: {lemma: 'ἐξωθέω', strongs: 'G1856'},
  },
  {
    lemma: 'ἔρως',
    form: /^ηρωτων$/,
    to: {lemma: 'ἐρωτάω', strongs: 'G2065', morphology: 'V.IAI3P'},
  },
  {
    lemma: 'ἐσθίω',
    form: /^εδει$/,
    to: {lemma: 'δεῖ', strongs: 'G1163', morphology: 'V.IAI3S'},
  },
  {
    lemma: 'ἐφίστημι',
    form: /^επιστη$/,
    at: /^Tob\.5\.5$/,
    to: {lemma: 'ἐπίσταμαι', strongs: 'G1987', morphology: 'V.PMI2S'},
  },
  {
    lemma: 'ἔχω',
    form: /^ηχον$/,
    at: /^Sir\.45\.9$/,
    to: {lemma: 'ἦχος', strongs: 'G2279', morphology: 'N.ASM'},
  },
  {
    lemma: 'ἡμεῖς',
    form: /^υμεισ$/,
    to: {lemma: 'ὑμεῖς', strongs: 'G5210', morphology: 'RP.NP'},
  },
  {
    lemma: 'ἥκω',
    form: /^ηκουσα$/,
    at: /^Isa\.21\.10$/,
    to: {lemma: 'ἀκούω', strongs: 'G191', morphology: 'V.AAI1S'},
  },
  {
    lemma: 'ἤμην',
    form: /^ημην$/,
    to: {lemma: 'εἰμί', strongs: 'G1510', morphology: 'V.IMI1S'},
  },
  {lemma: 'θυμόω', form: /^ηθυμησεν$/, to: {lemma: 'ἀθυμέω', strongs: 'G120'}},
  {
    lemma: 'ἱστός',
    form: /^ιστων$/,
    at: /^1Macc\.2\.27$/,
    to: {lemma: 'ἵστημι', strongs: 'G2476', morphology: 'V.PAPNSM'},
  },
];

/** Dictionary forms that are misspelt or a form of the text itself. */
const SPELLING: Correction[] = [
  {lemma: 'ἀβουλέω', to: {lemma: 'βούλομαι', strongs: 'G1014'}},
  {lemma: 'ἀδυνάω', to: {lemma: 'δύναμαι', strongs: 'G1410'}},
  {lemma: 'ἐβάρυναν', to: {lemma: 'βαρύνω', strongs: 'G925'}},
  {
    lemma: 'ἐμάκρυναν',
    to: {lemma: 'μακρύνω', strongs: '', morphology: 'V.AAI3P'},
  },
  {lemma: 'ἐμεγαλύνθω', to: {lemma: 'μεγαλύνω', strongs: 'G3170'}},
  {lemma: 'ἐνήδρευσαν', to: {lemma: 'ἐνεδρεύω', strongs: 'G1748'}},
  {lemma: 'ἔλαμψαν', to: {lemma: 'λάμπω', strongs: 'G2989'}},
  {lemma: 'ζνλόω', to: {lemma: 'ζηλόω', strongs: 'G2206'}},
  {lemma: 'θυαμαστόω', to: {lemma: 'θαυμαστόω', strongs: ''}},
  {lemma: 'ἴσνος', to: {lemma: 'ἴχνος', strongs: 'G2487'}},
  {lemma: 'ῥίτωω', to: {lemma: 'ῥίπτω', strongs: 'G4496'}},
  {lemma: 'στρερέω', to: {lemma: 'στερεόω', strongs: 'G4732'}},
  {
    lemma: 'Σῶσον',
    to: {lemma: 'σώζω', strongs: 'G4982', morphology: 'V.AAD2S'},
  },
  {lemma: 'τοῦτο', to: {lemma: 'οὗτος', strongs: 'G3778'}},
  {lemma: 'χιόνα', to: {lemma: 'χιών', strongs: 'G5510', morphology: 'N.ASF'}},
  {lemma: 'χρίνω', to: {lemma: 'χρίω', strongs: 'G5548'}},
  {lemma: 'χῶσαι', to: {lemma: 'χόω', strongs: '', morphology: 'V.AAN'}},
  {lemma: 'ψόαν', to: {lemma: 'ψόα', strongs: ''}},
];

export const CORRECTIONS: readonly Correction[] = [
  {lemma: 'θάπτω', form: /^παρεξ$/, to: {form: 'ἐτάφη'}},
  ...OTHER_WORDS,
  ...SINGLE,
  ...SPELLING,
  ...NUMBERS,
  ...NAMES,
];

/** Editorial notes on verses, by label. */
export const NOTES: Readonly<Record<string, string>> = {
  'Ps.13.3':
    'From “τάφος ἀνεῳγμένος” to the end the words are those of Romans 3:13–18, which joins Ps 5:9; 140:3; 10:7; Isa 59:7–8 and Ps 36:1. The Hebrew of this psalm does not have them. They probably came into the Greek psalm from Romans; Rahlfs is reported to print them in brackets. Do not use them as evidence of the older Greek psalm, or that Paul quotes one psalm here.',
};
