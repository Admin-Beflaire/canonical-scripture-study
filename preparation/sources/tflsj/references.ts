/**
 * Repair of the dates and persons that STEP added to the references of LSJ.
 * See spec.md, "Repair". A reference is the `title` of a mark whose text gives
 * the earliest date in it: `Refs 5th c.BC+`.
 */

/** Two orders of centuries before Christ that are written the wrong way round. */
const SPANS: [RegExp, string][] = [
  [/\b5th-6th c\.BC/g, '5th-4th c.BC'],
  [/\b4th-5th c\.BC/g, '6th-5th c.BC'],
];

/** An abbreviation of LSJ that was read as another person; what follows tells which. */
const PERSONS: [RegExp, string][] = [
  [
    /3rd c\.AD: Democritus Epigrammaticus(?!\)| Alch)/g,
    '5th c.BC: Democritus Philosophus',
  ],
  [
    /1st c\.AD\(\?\): Heraclitus(?= (?:\(\?\) )?\d)/g,
    '6th-5th c.BC: Heraclitus Philosophus',
  ],
  [/2nd c\.AD: Alexander Rhetor(?= \d)/g, '4th c.BC: Alexis Comicus'],
  [
    /2nd c\.AD: Alexander Rhetor(?= Aphr)\s+Aphr\./g,
    '3rd c.AD: Alexander Aphrodisiensis Philosophus',
  ],
  [
    /2nd c\.AD: Alexander Rhetor(?= Trall)\s+Trall\./g,
    '6th c.AD: Alexander Trallianus Medicus',
  ],
  [
    /4th c\.AD: Metrodorus Epigrammaticus(?= (?:“Herc|“fragment|\d))/g,
    '4th-3rd c.BC: Metrodorus Philosophus',
  ],
  [
    /1st c\.BC: Ptolemaeus Epigrammaticus(?= “(?:Alm|Centil|Phas|Hyp)\.)/g,
    '2nd c.AD: Ptolemaeus Mathematicus',
  ],
  [
    /7th c\.AD: Hephaestio Grammaticus(?! “?Astr)/g,
    '2nd c.AD: Hephaestio Grammaticus',
  ],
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
    reference,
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
