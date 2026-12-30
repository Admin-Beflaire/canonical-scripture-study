/**
 * Brown-Driver-Briggs of the Open Scriptures Hebrew Lexicon, for the words the
 * UBS dictionary does not cover: one article per `<entry>`, found by the headwords and Strong's numbers of the Lexical Index.
 * See spec.md in this directory.
 */
import {articleKey} from '@css/contracts/src/data/index.ts';
import type {Adapter, Element, Mapped, Rec} from '../../src/context.ts';
import {OpError} from '../../src/errors.ts';
import {
  compareFields,
  compareObjects,
  fieldsWithPreserved,
  groupObjects,
} from '../../src/checks/compare.ts';
import {text} from '../../src/common/keys.ts';
import {compact} from '../../src/common/text.ts';

const ENTRY = /<entry([^>]*)>(.*?)<\/entry>/gs;
const STATUS = /<status p="(\d+)">(\w+)<\/status>\s*$/;
const FRAME =
  /<\?xml [^>]*\?>|<\/?(?:lexicon|index|part|section)\b[^>]*>|<page p="\d+"\/>/g;
const INDEX =
  /^<w xlit="([^"]*)">([^<]*)<\/w>(?:\s*<pos>([^<]*)<\/pos>\s*<def>([^<]*)<\/def>)?\s*<xref([^>]*)\/>(?:\s*<etym([^>]*?)(?:\/>|>([^<]*)<\/etym>))?$/;

/**
 * The words the UBS dictionary does not cover, by Strong's number: those it has
 * no article for, mostly prepositions and particles, and those whose article
 * names less than half or half of the verses the word stands in, because it
 * is about another word of the number, or is empty.
 */
const WORDS = new Set(
  (
    '59 116 165 182 206 369 408 409 413 431 438 582 718 999 1219 1286 1417 1654 ' +
    '1723 1768 1888 1933 1934 2005 2006 2009 2107 2115 2125 2189 2269 2328 2776 ' +
    '3188 3228 3295 3333 3334 3415 3426 3455 3466 3541 3587 3588 3592 3605 3606 ' +
    '3705 3814 3826 3860 3861 3863 3884 3919 3926 3966 4035 4090 4147 4165 4168 ' +
    '4337 4338 4480 4481 4482 4587 4596 4610 4629 4675 4713 4761 4846 4994 4995 ' +
    '5048 5049 5118 5132 5225 5240 5259 5300 5304 5316 5436 5502 5750 5751 5893 ' +
    '5906 5920 5921 5922 5961 5973 5974 5976 5978 6176 6177 6252 6331 6391 6434 ' +
    '6435 6634 6689 6903 6990 7034 7066 7177 7260 7297 7417 7498 7571 7653 7654 ' +
    '7846 7975 8076 8132 8140 8292 8321 8322 8356 8483 8523 8577'
  ).split(' '),
);

type Attributes = Record<string, string>;

/** One entry of the Lexical Index. */
interface Indexed {
  id: string;
  /** Headword, transliteration, part of speech and gloss, as supplied. */
  words: [string, string, string?, string?];
  xref: Attributes;
  etym: Attributes;
}

interface Entry extends Element {
  attributes: Attributes;
  body: string;
  headword: string;
  page: string;
  status: string;
  index: Indexed[];
}

const spec = (message: string, at: string, detail: string) =>
  new OpError('spec', message, [{at, detail}]);

function attributes(tag: string, allowed: readonly string[], at: string) {
  const pairs = [...tag.matchAll(/\s+(\w+)="([^"]*)"/g)];
  if (
    pairs.map(([pair]) => pair).join('') !== tag.trimEnd() ||
    pairs.some(([, name]) => !allowed.includes(name))
  )
    throw spec('Tag outside the declared layout', at, tag.trim());
  return Object.fromEntries(pairs.map(([, name, value]) => [name, value]));
}

/** The entries of one XML file; everything outside them must be its declared frame. */
function entriesOf(name: string, root: string, bytes: Uint8Array) {
  const xml = text(bytes).replace(/^\uFEFF/, '');
  const outside = xml.replace(ENTRY, '').replace(FRAME, '').trim();
  if (!xml.includes(`<${root} `) || outside)
    throw spec(
      'Input is not the declared XML file',
      name,
      outside.slice(0, 80),
    );
  return [...xml.matchAll(ENTRY)].map(([, tag, body]) => ({tag, body}));
}

function readIndex(name: string, bytes: Uint8Array): Indexed[] {
  return entriesOf(name, 'index', bytes).map(({tag, body}) => {
    const {id} = attributes(tag, ['id'], name);
    const at = `${name}:${id}`;
    const match = INDEX.exec(body.trim());
    if (!id || !match) throw spec('Index entry outside the layout', at, 'form');
    const [, xlit, w, pos, def, xref, etym = ''] = match;
    return {
      id,
      words: [w, xlit, pos, def],
      xref: attributes(xref, ['bdb', 'strong', 'aug', 'twot'], at),
      etym: attributes(etym, ['root', 'type'], at),
    };
  });
}

function read(inputs: ReadonlyMap<string, Uint8Array>): Entry[] {
  const index = readIndex(
    'lexical-index.xml',
    inputs.get('lexical-index.xml')!,
  );
  const byEntry = new Map<string, Indexed[]>();
  for (const row of index)
    if (row.xref.bdb)
      byEntry.set(row.xref.bdb, [...(byEntry.get(row.xref.bdb) ?? []), row]);
  const seen = new Set<string>();
  const entries = entriesOf(
    'brown-driver-briggs.xml',
    'lexicon',
    inputs.get('brown-driver-briggs.xml')!,
  ).map(({tag, body}): Entry => {
    const own = attributes(tag, ['id', 'type', 'mod', 'cite', 'form'], 'entry');
    const at = `brown-driver-briggs.xml:${own.id}`;
    const status = STATUS.exec(body);
    const headword = /<w\b[^>]*>([^<]+)<\/w>/.exec(body);
    if (!own.id || seen.has(own.id) || !status || !headword)
      throw spec('Entry outside the declared layout', at, 'id, status or word');
    seen.add(own.id);
    return {
      object: own.id.split('.')[0],
      at,
      attributes: own,
      body: body.slice(0, status.index),
      headword: headword[1],
      page: status[1],
      status: status[2],
      index: byEntry.get(own.id) ?? [],
    };
  });
  const lost = [...byEntry.keys()].find(id => !seen.has(id));
  if (lost) throw spec('Index names an unknown BDB entry', lost, 'bdb');
  return entries.flatMap(entry => {
    const own = entry.index.filter(({xref}) => WORDS.has(xref.strong ?? ''));
    return own.length ? [{...entry, index: own}] : [];
  });
}

/** The Strong's identifiers of an index entry: the number, and with STEP's letter. */
function strongs({strong = '', aug}: Attributes): string[] {
  if (!/^\d+$/.test(strong)) return [];
  const key = `strong:H${strong.padStart(4, '0')}`;
  return aug ? [key, key + aug.toUpperCase()] : [key];
}

function article(entry: Entry): Rec {
  const {id, type, mod, cite, form} = entry.attributes;
  return compact({
    id: `bdb:${id}`,
    k: [
      ...new Set([
        ...entry.index.flatMap(row => strongs(row.xref)),
        `lemma:${entry.headword.trim()}`,
        ...entry.index.map(row => `lemma:${row.words[0].trim()}`),
      ]),
    ],
    h: entry.headword,
    b: entry.body.replace(/\s+/g, ' ').trim(),
    by: 'OSHL',
    type,
    mod,
    cite,
    form,
    page: entry.page,
    status: entry.status,
    ix: entry.index.map(({words: [w, tr, pos, def], xref, etym}) =>
      compact({
        w,
        tr,
        pos,
        def,
        strong: xref.strong,
        aug: xref.aug,
        twot: xref.twot,
        root: etym.root,
        type: etym.type,
      }),
    ),
  });
}

/** The index data of an entry, built from its supplied values for comparison. */
function suppliedIndex(entry: Entry): Rec[] {
  return entry.index.map(row => {
    const values: Rec = {};
    const put = (field: string, value: string | undefined) => {
      if (value) values[field] = value;
    };
    ['w', 'tr', 'pos', 'def'].forEach((f, i) => put(f, row.words[i]));
    for (const field of ['strong', 'aug', 'twot']) put(field, row.xref[field]);
    for (const field of ['root', 'type']) put(field, row.etym[field]);
    return values;
  });
}

function keysOf(entry: Entry): string[] {
  const keys: string[] = [];
  for (const {xref} of entry.index) {
    const number = Number(xref.strong);
    if (!number) continue;
    const plain = 'strong:H' + String(10_000 + number).slice(1);
    keys.push(plain);
    if (xref.aug) keys.push(plain + xref.aug.toUpperCase());
  }
  keys.push(`lemma:${entry.headword.trim()}`);
  for (const {words} of entry.index) keys.push(`lemma:${words[0].trim()}`);
  return keys.filter((key, i) => keys.indexOf(key) === i);
}

const key = (row: Element) => articleKey('bdb', row.object);

export const adapter: Adapter = {
  read: inputs => read(new Map([...inputs])),
  map: elements =>
    [...groupObjects(elements as Entry[], key)].map(
      ([object, rows]): Mapped => ({
        key: object,
        records: rows.map(row => ({form: 'article', record: article(row)})),
      }),
    ),
  check: (elements, stored, options) =>
    compareObjects(
      groupObjects(elements as Entry[], key),
      stored,
      (row, record, items) =>
        compareFields(
          record,
          fieldsWithPreserved(
            record,
            [
              ['id', `bdb:${row.attributes.id}`],
              ['k', keysOf(row)],
              ['h', row.headword],
              ['b', row.body.split(/\s+/).filter(Boolean).join(' ')],
              ['by', 'OSHL'],
              ...['type', 'mod', 'cite', 'form'].map(
                field => [field, row.attributes[field]] as const,
              ),
              ['page', row.page],
              ['status', row.status],
              ['ix', suppliedIndex(row)],
            ],
            options?.preserved,
            'by',
          ),
          row.at,
          items,
        ),
    ),
};
