// Generates the NRSVA verse list from the pinned STEPBible TVTMS file and runs
// its coverage gate (Source Records and R2 §2.2). Usage:
//   node scripts/nrsva.mjs --expected <verse list json> [--input <tvtms file>]
//        [--out <nrsva.json>] [--report <report.json>]
// The list is written only when the gate passes; otherwise the differences are
// reported and the exit status is 1. The input file is never committed.
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

export const INPUT = {
  repository: 'https://github.com/STEPBible/STEPBible-Data',
  commit: '5de0a47f35f0fc13dfe1430d104e5db8a4285f9c',
  file: 'Versification/TVTMS - Translators Versification Traditions with Methodology for Standardisation for Eng+Heb+Lat+Grk+Others - STEPBible.org CC BY.txt',
  sha256: 'c42cdfec1ae82d3e0c7e2f6a89d73bbed28ede4cf3fe18d5582626881e8d5c78',
  license: 'CC BY 4.0',
  attribution:
    'Data created by www.STEPBible.org based on work at Tyndale House Cambridge (CC BY 4.0)',
  notice:
    'Versification data only, used under CC BY 4.0; changes: reference labels derived by the two rules below.',
};

export const RULES = [
  'A psalm title that the input records for a psalm becomes verse 0.',
  'A lettered chapter or verse that the input records keeps its letter.',
];

const OSIS = Object.fromEntries(
  (
    'Gen Exo:Exod Lev Num Deu:Deut Jos:Josh Jdg:Judg Rut:Ruth 1Sa:1Sam 2Sa:2Sam 1Ki:1Kgs 2Ki:2Kgs ' +
    '1Ch:1Chr 2Ch:2Chr Ezr:Ezra Neh Est:Esth Job Psa:Ps Pro:Prov Ecc:Eccl Sng:Song Isa Jer Lam ' +
    'Ezk:Ezek Dan Hos Jol:Joel Amo:Amos Oba:Obad Jon:Jonah Mic Nam:Nah Hab Zep:Zeph Hag Zec:Zech Mal ' +
    'Mat:Matt Mrk:Mark Luk:Luke Jhn:John Act:Acts Rom 1Co:1Cor 2Co:2Cor Gal Eph Php:Phil Col ' +
    '1Th:1Thess 2Th:2Thess 1Ti:1Tim 2Ti:2Tim Tit:Titus Phm:Phlm Heb Jas 1Pe:1Pet 2Pe:2Pet ' +
    '1Jn:1John 2Jn:2John 3Jn:3John Jud:Jude Rev Tob Jdt Esg:EsthGr Wis Sir Bar Lje:EpJer Sus Bel ' +
    '1Ma:1Macc 2Ma:2Macc 1Es:1Esd Man:PrMan Ps2:AddPs 3Ma:3Macc 2Es:2Esd 4Ma:4Macc'
  )
    .split(' ')
    .map(pair => pair.split(':'))
    .map(([code, osis]) => [code, osis ?? code]),
);

const ENGLISH = /^(Eng-|EngTitle|English$|NRSV$)/;
const REF =
  /^([1-4]?[A-Za-z]{2,3})\.([0-9A-Za-z]{1,8}):(Title|[0-9]+)(?:!([a-z]))?(?:-([0-9]+))?$/;

/** Rows of the Expanded section: {type, ref} for every English-tradition row. */
export function englishRows(text) {
  const lines = text.replace(/^[\uFEFF]/u, '').split('\n');
  const start = lines.findIndex(line =>
    line.startsWith('#DataStart(Expanded)'),
  );
  const end = lines.findIndex(line => line.startsWith('#DataEnd(Expanded)'));
  if (start < 0 || end < start)
    throw new Error('TVTMS Expanded section not found');
  return lines
    .slice(start + 1, end)
    .map(line => line.split('\t'))
    .filter(cells => cells.length > 3 && cells[0].trim() && cells[1].trim())
    .filter(cells =>
      cells[0].split('+').some(token => ENGLISH.test(token.trim())),
    )
    .map(cells => ({type: cells[0].trim(), ref: cells[1].trim()}));
}

/** Convert one TVTMS reference to `[book, chapter, verse]` labels, or null. */
export function convert(ref) {
  const match = REF.exec(ref);
  const book = match && OSIS[match[1]];
  if (!match || !book) return null;
  const [, , chapter, verse, letter, to] = match;
  if (verse === 'Title') return [[book, chapter, '0']];
  const first = Number(verse);
  const last = to ? Number(to) : first;
  if (letter ? to : last < first) return null;
  return Array.from({length: last - first + 1}, (_, i) => [
    book,
    chapter,
    String(first + i) + (letter ?? ''),
  ]);
}

/** Derive the verse list; `problems` lists references the rules cannot convert. */
export function derive(text) {
  const found = new Map();
  const problems = new Set();
  for (const {ref} of englishRows(text)) {
    const labels = convert(ref);
    if (!labels) problems.add(ref);
    for (const [book, chapter, verse] of labels ?? []) {
      if (!found.has(book)) found.set(book, new Map());
      const chapters = found.get(book);
      if (!chapters.has(chapter)) chapters.set(chapter, new Set());
      chapters.get(chapter).add(verse);
    }
  }
  return {books: found, problems: [...problems].sort()};
}

const part = value => {
  const [, digits, suffix] = /^(\d*)(.*)$/.exec(value);
  return [digits ? Number(digits) : -1, suffix];
};
const byPart = (a, b) => {
  const [na, sa] = part(a);
  const [nb, sb] = part(b);
  return na - nb || (sa < sb ? -1 : sa > sb ? 1 : 0);
};

/** The list in the shape of the nrsva.json `books` field, books in `order`. */
export function toList({books}, order) {
  return Object.fromEntries(
    order
      .filter(book => books.has(book))
      .map(book => [
        book,
        [...books.get(book)]
          .sort(([a], [b]) => byPart(a, b))
          .map(([chapter, verses]) => [chapter, [...verses].sort(byPart)]),
      ]),
  );
}

const flatten = list =>
  Object.entries(list).flatMap(([book, chapters]) =>
    chapters.flatMap(([chapter, verses]) =>
      verses.map(verse => `${book}.${chapter}.${verse}`),
    ),
  );

/** Coverage gate: every label of the expected numbering, and no other. */
export function verifyCoverage(list, expected) {
  const have = new Set(flatten(list));
  const want = new Set(flatten(expected));
  return {
    missing: [...want].filter(label => !have.has(label)),
    extra: [...have].filter(label => !want.has(label)),
  };
}

/** The generated file: provenance header, then the list; same input, same bytes. */
export function render(list) {
  return (
    JSON.stringify({input: INPUT, rules: RULES, books: list}, null, 1)
      .replace(/\n\s+\[/g, '\n[')
      .replace(/\n\s+("[^"]*")/g, '\n$1') + '\n'
  );
}

export function verifyInput(bytes) {
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== INPUT.sha256)
    throw new Error(`TVTMS input differs from the pin: ${digest}`);
}

export async function download() {
  const url = `https://raw.githubusercontent.com/STEPBible/STEPBible-Data/${INPUT.commit}/${encodeURI(INPUT.file).replaceAll('+', '%2B')}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed: ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function main(argv) {
  const arg = name => argv[argv.indexOf(name) + 1];
  if (!argv.includes('--expected')) throw new Error('--expected is required');
  const bytes = argv.includes('--input')
    ? readFileSync(arg('--input'))
    : await download();
  verifyInput(bytes);
  const {BOOKS} = await import('../src/data/books.ts');
  const derived = derive(bytes.toString('utf8'));
  const list = toList(derived, BOOKS);
  const expected = JSON.parse(readFileSync(arg('--expected'), 'utf8'));
  const gate = verifyCoverage(list, expected.books ?? expected);
  const pass =
    !gate.missing.length && !gate.extra.length && !derived.problems.length;
  if (argv.includes('--report'))
    writeFileSync(
      arg('--report'),
      JSON.stringify({...gate, problems: derived.problems}) + '\n',
    );
  console.log(
    JSON.stringify({
      pass,
      missing: gate.missing.length,
      extra: gate.extra.length,
      problems: derived.problems.length,
    }),
  );
  if (pass && argv.includes('--out')) writeFileSync(arg('--out'), render(list));
  process.exitCode = pass ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 2;
  });
