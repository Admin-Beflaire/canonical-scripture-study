// Generates the NRSVA verse list from the pinned STEP Bible StandardTable file
// and runs its coverage gate (Source Records and R2 §2.2). Usage:
//   node scripts/nrsva.mjs --input <StandardTable CSV> --expected <nrsva-1.json>
//        --reconciliation <nrsva-reconciliation-1.json> [--out <nrsva.json>]
//        [--report <report.json>]
// The list is written only when the gate passes; otherwise the differences are
// reported and the exit status is 1. The input file is never committed.
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

export const INPUT = {
  name: 'STEP Bible StandardTable, Sheet1 column A',
  url: 'https://docs.google.com/spreadsheets/d/1gg3l-_LbTFKYdXEPrYMmEzqVNCOcawnVT1Kz42PUbQE/export?format=csv&gid=0',
  retrieved: '2026-12-16T11:08Z',
  sha256: '024f4f47a49cc565f6c3d6c261bc7f791c558fe0258f62e903674395707c9c13',
  size: 745069,
  license: 'CC BY 4.0',
  attribution:
    'Data created by www.STEPBible.org based on work at Tyndale House Cambridge (CC BY 4.0)',
  notice:
    'Verse numbering only, used under CC BY 4.0; changes: reference labels derived by the rules below.',
};

export const RULES = [
  'The input book code maps to its OSIS book of the contracts list; Esg to EsthGr, S3Y to PrAzar, Ps2 to AddPs, 1Es to 1Esd, 2Es to 2Esd.',
  'Bar.6:n becomes EpJer.1.n.',
  'A psalm title is verse 0 in the input and stays so.',
  'Greek Esther additions become lettered chapters numbered from 1: A = 11:2-12:6, B = 13:1-7, C = 13:8-14:19, D = 15:1-16, E = 16:1-24, F = 10:4-13 then 11:1; the remaining labels keep their numbers.',
];

const OSIS = Object.fromEntries(
  (
    'Gen Exo:Exod Lev Num Deu:Deut Jos:Josh Jdg:Judg Rut:Ruth 1Sa:1Sam 2Sa:2Sam 1Ki:1Kgs 2Ki:2Kgs ' +
    '1Ch:1Chr 2Ch:2Chr Ezr:Ezra Neh Est:Esth Job Psa:Ps Pro:Prov Ecc:Eccl Sng:Song Isa Jer Lam ' +
    'Ezk:Ezek Dan Hos Jol:Joel Amo:Amos Oba:Obad Jon:Jonah Mic Nam:Nah Hab Zep:Zeph Hag Zec:Zech Mal ' +
    'Mat:Matt Mrk:Mark Luk:Luke Jhn:John Act:Acts Rom 1Co:1Cor 2Co:2Cor Gal Eph Php:Phil Col ' +
    '1Th:1Thess 2Th:2Thess 1Ti:1Tim 2Ti:2Tim Tit:Titus Phm:Phlm Heb Jas 1Pe:1Pet 2Pe:2Pet ' +
    '1Jn:1John 2Jn:2John 3Jn:3John Jud:Jude Rev Tob Jdt Esg:EsthGr Wis Sir Bar S3Y:PrAzar Sus Bel ' +
    '1Ma:1Macc 2Ma:2Macc 1Es:1Esd 2Es:2Esd Man:PrMan Ps2:AddPs 3Ma:3Macc 4Ma:4Macc'
  )
    .split(' ')
    .map(pair => pair.split(':'))
    .map(([code, osis]) => [code, osis ?? code]),
);

const REF = /^([0-9A-Za-z]{3})\.([0-9]+):([0-9]+)$/;

// Greek Esther additions: [letter, [chapter, first verse], [chapter, last verse]].
const ADDITIONS = [
  ['A', [11, 2], [12, 6]],
  ['B', [13, 1], [13, 7]],
  ['C', [13, 8], [14, 19]],
  ['D', [15, 1], [15, 16]],
  ['E', [16, 1], [16, 24]],
  ['F', [10, 4], [10, 13]],
  ['F', [11, 1], [11, 1]],
];

/**
 * The reference rows of the input: every row after the `NRSV` column heading.
 * A blank row or a book heading (`Genesis,:`) is skipped; any other row must
 * hold a readable reference, or the script stops naming the row and value.
 */
export function referenceLines(text) {
  const lines = text.replace(/^\uFEFF/u, '').split(/\r?\n/);
  const start = lines.findIndex(line => line.startsWith('NRSV,'));
  if (start < 0) throw new Error('StandardTable NRSV heading not found');
  return lines.slice(start + 1).flatMap((line, i) => {
    const [first, second] = line.split(',').map(cell => cell.trim());
    if (!first && !second) return [];
    if (second === ':' && first && !/[.:]/.test(first)) return [];
    if (!REF.test(first))
      throw new Error(`Unreadable reference at row ${start + i + 2}: ${first}`);
    return [first];
  });
}

/** Convert one input reference to `[book, chapter, verse]` labels, or null. */
export function convert(ref) {
  const match = REF.exec(ref);
  const book = match && OSIS[match[1]];
  if (!book) return null;
  const [, , chapter, verse] = match;
  return book === 'Bar' && chapter === '6'
    ? ['EpJer', '1', verse]
    : [book, chapter, verse];
}

/**
 * Derive the verse list; `problems` lists duplicates and references the rules
 * cannot convert, or Greek Esther additions that are not given whole.
 */
export function derive(text) {
  const found = new Map();
  const problems = [];
  const seen = new Set();
  const esther = new Map();
  for (const ref of referenceLines(text)) {
    if (seen.has(ref)) problems.push(`duplicate ${ref}`);
    seen.add(ref);
    const label = convert(ref);
    if (!label) {
      problems.push(`unconvertible ${ref}`);
      continue;
    }
    if (label[0] === 'EsthGr') {
      esther.set(`${label[1]}:${label[2]}`, label);
      continue;
    }
    add(found, label);
  }
  const used = new Set();
  const letterCount = new Map();
  for (const [letter, [c1, v1], [c2, v2]] of ADDITIONS) {
    for (let c = c1; c <= c2; c++) {
      const last = c === c2 ? v2 : lastOf(esther, c);
      for (let v = c === c1 ? v1 : 1; v <= last; v++) {
        const key = `${c}:${v}`;
        if (!esther.has(key)) {
          problems.push(`Esg.${key} missing from addition ${letter}`);
          continue;
        }
        used.add(key);
        const n = (letterCount.get(letter) ?? 0) + 1;
        letterCount.set(letter, n);
        add(found, ['EsthGr', letter, String(n)]);
      }
    }
  }
  for (const [key, label] of esther) if (!used.has(key)) add(found, label);
  return {books: found, problems: [...new Set(problems)].sort()};
}

function lastOf(esther, chapter) {
  let last = 0;
  for (const key of esther.keys()) {
    const [c, v] = key.split(':').map(Number);
    if (c === chapter) last = Math.max(last, v);
  }
  return last;
}

function add(found, [book, chapter, verse]) {
  if (!found.has(book)) found.set(book, new Map());
  const chapters = found.get(book);
  if (!chapters.has(chapter)) chapters.set(chapter, new Set());
  chapters.get(chapter).add(verse);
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
  const books = Object.entries(list).map(
    ([book, chapters]) =>
      ` ${JSON.stringify(book)}: [\n` +
      chapters.map(chapter => `  ${JSON.stringify(chapter)}`).join(',\n') +
      '\n ]',
  );
  return (
    `{\n "input": ${JSON.stringify(INPUT)},\n "rules": ${JSON.stringify(RULES)},\n "books": {\n` +
    books.join(',\n') +
    '\n }\n}\n'
  );
}

export function verifyInput(bytes) {
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== INPUT.sha256)
    throw new Error(`StandardTable input differs from the pin: ${digest}`);
}

/**
 * The comparison basis (`nrsva-1.json`) projected into the approved numbering:
 * its 84-book inventory without the reader extensions, `Ps151` as `AddPs`, and
 * Greek Esther chapters 11-16 as the lettered additions (chapter 10 verses 4-13
 * as F.1-10).
 */
export function projectBasis(basis) {
  const list = {};
  for (const {
    book_id,
    last_verses,
    first_verse_overrides = {},
  } of basis.books) {
    const book = book_id === 'Ps151' ? 'AddPs' : book_id;
    const chapters = [];
    last_verses.forEach((last, i) => {
      const chapter = String(i + 1);
      const first = first_verse_overrides[chapter] ?? 1;
      for (let v = first; v <= last; v++) {
        let target = [book, chapter, v];
        if (book === 'EsthGr') target = projectEsther(Number(chapter), v);
        const [b, c, n] = target;
        chapters.push([b, c, String(n)]);
      }
    });
    for (const [b, c, n] of chapters) {
      list[b] ??= [];
      let entry = list[b].find(([name]) => name === c);
      if (!entry) list[b].push((entry = [c, []]));
      entry[1].push(n);
    }
  }
  return list;
}

function projectEsther(chapter, verse) {
  for (const [letter, [c1, v1], [c2, v2]] of ADDITIONS) {
    if (
      (chapter > c1 || (chapter === c1 && verse >= v1)) &&
      (chapter < c2 || (chapter === c2 && verse <= v2))
    ) {
      return ['EsthGr', letter, additionNumber(letter, chapter, verse)];
    }
  }
  return ['EsthGr', String(chapter), verse];
}

// Position of a verse inside its addition, counted over the basis numbering.
function additionNumber(letter, chapter, verse) {
  const sizes = {11: 12, 12: 6, 13: 18, 14: 19, 15: 16, 16: 24, 10: 13};
  let n = 0;
  for (const [l, [c1, v1], [c2, v2]] of ADDITIONS) {
    if (l !== letter) continue;
    for (let c = c1; c <= c2; c++) {
      for (let v = c === c1 ? v1 : 1; v <= (c === c2 ? v2 : sizes[c]); v++) {
        n++;
        if (c === chapter && v === verse) return n;
      }
    }
  }
  throw new Error(
    `Greek Esther ${chapter}:${verse} is not in addition ${letter}`,
  );
}

/**
 * The gate of Source Records and R2 §2.2: no label of the basis is missing and
 * the generated labels beyond it equal the reconciliation table exactly.
 */
export function verifyGate(list, basis, reconciliation) {
  const {missing, extra} = verifyCoverage(list, projectBasis(basis));
  const approved = new Set(reconciliation.labels.map(({label}) => label));
  return {
    missing,
    extra: extra.filter(label => !approved.has(label)),
    unused: [...approved].filter(label => !extra.includes(label)),
  };
}

/** Greek Esther chapters 1-10 must equal the verses of `Esth`. */
export function estherProblems(list) {
  const numeric = (list.EsthGr ?? []).filter(([chapter]) =>
    /^\d+$/.test(chapter),
  );
  return JSON.stringify(numeric) === JSON.stringify(list.Esth)
    ? []
    : ['Greek Esther chapters 1-10 differ from Esth'];
}

async function main(argv) {
  const arg = name => argv[argv.indexOf(name) + 1];
  for (const name of ['--input', '--expected', '--reconciliation'])
    if (!argv.includes(name)) throw new Error(`${name} is required`);
  const bytes = readFileSync(arg('--input'));
  verifyInput(bytes);
  const {READER_BOOKS} = await import('../src/data/books.ts');
  const derived = derive(bytes.toString('utf8'));
  const list = toList(derived, READER_BOOKS);
  const basis = JSON.parse(readFileSync(arg('--expected'), 'utf8'));
  const table = JSON.parse(readFileSync(arg('--reconciliation'), 'utf8'));
  const gate = verifyGate(list, basis, table);
  const problems = [...derived.problems, ...estherProblems(list)];
  const missingBooks = READER_BOOKS.filter(book => !list[book]);
  const pass =
    !gate.missing.length &&
    !gate.extra.length &&
    !gate.unused.length &&
    !problems.length &&
    !missingBooks.length;
  if (argv.includes('--report'))
    writeFileSync(
      arg('--report'),
      JSON.stringify({...gate, problems, missingBooks}) + '\n',
    );
  console.log(
    JSON.stringify({
      pass,
      labels: Object.values(list)
        .flat()
        .reduce((sum, [, verses]) => sum + verses.length, 0),
      missing: gate.missing.length,
      extra: gate.extra.length,
      unused: gate.unused.length,
      problems: problems.length,
      missingBooks,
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
