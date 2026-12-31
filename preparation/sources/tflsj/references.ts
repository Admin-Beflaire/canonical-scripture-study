/**
 * Repair of the dates and persons that STEP added to the references of LSJ.
 * See spec.md, "Repair". A reference is the `title` of a mark whose text gives
 * the earliest date in it: `Refs 5th c.BC+`.
 */

/** Two orders of centuries before Christ that are written the wrong way round. */
const SPANS: [RegExp, string][] = [
  [/\b5(?:th)?-6th c\.BC/g, '5th-4th c.BC'],
  [/\b4(?:th)?-5th c\.BC/g, '6th-5th c.BC'],
];

/**
 * After a number LSJ names the editor by an initial, `“Rh.” 1.256 S.`, or adds
 * `A.D.` to a year. These were read as the authors with that abbreviation. An
 * author who is meant there has a number or a title behind the name.
 */
const INITIALS: Readonly<Record<string, string>> = {
  'Aeschylus Tragicus': 'A.',
  'Apollonius Dyscolus Grammaticus': 'A.D.',
  'Bacchylides Lyricus': 'B.',
  'Demosthenes Orator': 'D.',
  'Josephus Historicus': 'J.',
  'Sophocles Tragicus': 'S.',
};
const INITIAL = new RegExp(
  String.raw`(\d[a-z]? )[\dstndrh-]+ c\.(?:BC|AD): (${Object.keys(INITIALS).join('|')})(?!\s*(?:\d|“|p\.|\[(?:same|prev)|Chr))\.?`,
  'gu',
);

/**
 * An abbreviation of LSJ that was read as another author; what follows the
 * name tells which. A bare name between brackets is the poet of an epigram.
 */
const PERSONS: [RegExp, string][] = [
  [
    /[\dsth-]+ c\.BC: Aeschylus Tragicus 4th c\.BC: Demosthenes Orator\.?/g,
    'A.D.',
  ],
  [/I\.- ?5th c\.BC: Euripides Tragicus\.?/g, 'I.-E.'],
  [/2nd c\.AD: Athenaeus Epigrammaticus “?Mech\.”?/g, 'Athenaeus Mechanicus'],
  [
    /1st c\.BC: Ptolemaeus Epigrammaticus “?Euerg\.”?/g,
    '2nd c.BC: Ptolemaeus Euergetes II',
  ],
  [/3rd c\.AD: Democritus Epigrammaticus Alch\./g, 'Democritus Alchemista'],
  [
    /3rd c\.AD: Democritus Epigrammaticus(?!\)| cited in Zos)/g,
    '5th c.BC: Democritus Philosophus',
  ],
  [
    /1st c\.AD(?:\(\?\))?: Heraclitus(?= (?:\(\?\) )?\d|\] \d| \[same place\]| cited in)/g,
    '6th-5th c.BC: Heraclitus Philosophus',
  ],
  [/2nd c\.AD: Alexander Rhetor(?= \d)/g, '4th c.BC: Alexis Comicus'],
  [
    /2nd c\.AD: Alexander Rhetor Aphr\./g,
    '3rd c.AD: Alexander Aphrodisiensis Philosophus',
  ],
  [
    /2nd c\.AD: Alexander Rhetor Trall\./g,
    '6th c.AD: Alexander Trallianus Medicus',
  ],
  [
    /4th c\.AD: Metrodorus Epigrammaticus(?= (?:“Herc|“fragment|\d))/g,
    '4th-3rd c.BC: Metrodorus Philosophus',
  ],
  [
    /1st c\.BC: Ptolemaeus Epigrammaticus(?= “(?:Alm|Centil|Geog|Hyp|Phas|Tetr)\.)/g,
    '2nd c.AD: Ptolemaeus Mathematicus',
  ],
  [
    /7th c\.AD: Hephaestio Grammaticus “?Astr\.”?/g,
    '4th c.AD: Hephaestio Astrologus',
  ],
  [/7th c\.AD: Hephaestio Grammaticus/g, '2nd c.AD: Hephaestio Grammaticus'],
  [
    /1st c\.BC: Zosimus Epigrammaticus Alch\./g,
    '3rd-4th c.AD: Zosimus Alchemista',
  ],
  [/1st c\.BC: Zosimus Epigrammaticus(?= \d)/g, '5th c.AD: Zosimus Historicus'],
  [
    /4th c\.BC: Demosthenes Orator Chr\. ?/g,
    '1st-2nd c.AD: Dio Chrysostomus Sophista ',
  ],
  [/5th c\.BC: Magnes Comicus Mae\./g, 'Magnesia on the Maeander'],
  [/5th c\.BC: Magnes Comicus Thess\./g, 'Magnesia in Thessaly'],
  [
    /2nd c\.AD: Apollonius Biographus Perg\./g,
    '3rd-2nd c.BC: Apollonius Pergaeus Geometra',
  ],
  [
    /2nd c\.AD: Apollonius Biographus Cit\./g,
    '1st c.BC: Apollonius Citiensis Medicus',
  ],
  [
    /1st c\.BC\(\?\): Satyrus Epigrammaticus(?= (?:“Vit\.Eur|\d))/g,
    '3rd c.BC: Satyrus Historicus',
  ],
  [
    /1st c\.BC\(\?\): Maximus Astrologus Tyr\./g,
    '2nd c.AD: Maximus Tyrius Sophista',
  ],
  [
    /7th-6th c\.BC: Alcaeus Lyricus Comedy texts/g,
    '5th-4th c.BC: Alcaeus Comicus',
  ],
  [
    /2nd c\.AD: Phrynichus Atticista Comedy texts/g,
    '5th c.BC: Phrynichus Comicus',
  ],
  [
    /6th c\.AD: Thomas Epigrammaticus Mag\./g,
    '13th-14th c.AD: Thomas Magister',
  ],
  [
    /2nd c\.AD: Athenaeus Epigrammaticus(?!\))/g,
    '2nd-3rd c.AD: Athenaeus Grammaticus',
  ],
  [
    /2nd c\.AD(?:\(\?\))?: Pollianus Epigrammaticus(?!\))/g,
    '2nd c.AD: Pollux Grammaticus',
  ],
  [/4th c\.AD: Heniochus Comicus/g, '4th c.BC: Heniochus Comicus'],
  [/4th c\.AD: Dieuches Medicus/g, '4th c.BC: Dieuches Medicus'],
  [/5th c\.AD: Cypria(?= “fragment)/g, 'Cypria'],
  [/5th c\.AD: Cypria\b/g, 'Cyprian dialect'],
  [/\bLegal icographus/g, 'Lexicographus'],
];

const DATE = /(\d+)(?:st|nd|rd|th)?(?:-\d+(?:st|nd|rd|th))? c\.\s?(BC|AD)/g;

/** The first century of the earliest date, as the marks give it. */
function earliest(reference: string): string | undefined {
  const [first] = [...reference.matchAll(DATE)]
    .map(([, century, era]) => ({
      at: era === 'BC' ? -Number(century) : Number(century),
      era,
    }))
    .sort((a, b) => a.at - b.at);
  if (!first) return;
  const century = Math.abs(first.at);
  const ending =
    {1: 'st', 2: 'nd', 3: 'rd'}[
      century < 11 || century > 13 ? century % 10 : 0
    ] ?? 'th';
  return `${century}${ending} c.${first.era}`;
}

const repaired = (reference: string) =>
  [...PERSONS, ...SPANS].reduce(
    (text, [wrong, right]) => text.replace(wrong, right),
    reference.replace(
      INITIAL,
      (_, number: string, author: string) => number + INITIALS[author],
    ),
  );

/** An article with the dates and persons of its references repaired; its marks follow. */
export function repairReferences(body: string): string {
  const marked = body.replace(
    /(title="([^"]*)">)([^<]*)<\/a>/g,
    (mark, opening: string, reference: string, label: string) => {
      const right = repaired(reference);
      if (right === reference) return mark;
      const date = earliest(right);
      const shown = date
        ? label.replace(/\d+(?:st|nd|rd|th) c\.(?:BC|AD)/, date)
        : label.replace(/\+?\d+(?:st|nd|rd|th) c\.(?:BC|AD)\+?/, '').trim();
      return `${opening}${shown}</a>`;
    },
  );
  return repaired(marked);
}
