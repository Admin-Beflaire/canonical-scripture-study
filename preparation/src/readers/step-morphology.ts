/**
 * Reader and mapping of STEP's full morphology code expansions (TEHMC, TEGMC):
 * one element per `$` record of four lines, one article per supplied code, and
 * one article for the table of the brief codes that the lexicons use.
 */
import {articleKey} from '@css/contracts/src/data/index.ts';
import type {Adapter, Element, Mapped, Rec} from '../context.ts';
import {OpError} from '../errors.ts';
import {
  compareFields,
  compareObjects,
  fieldsWithPreserved,
  groupObjects,
} from '../checks/compare.ts';
import type {Fields} from '../checks/compare.ts';
import {text} from '../common/keys.ts';
import {compact} from '../common/text.ts';

const CODE = /^[A-Za-z][A-Za-z0-9-]*$/;
/** Starts the one TEGMC expansion left in the provider's working layout, inside the record before it. */
const WORKING = '\fV-PMO-3P';

interface Code extends Element {
  code: string;
  /** Elements, summary, explanation and example, as supplied. */
  lines: [string, string, string, string];
}

/** The table of the lexicons' brief codes, whole and as supplied. */
interface Brief extends Element {
  title: string;
  table: string;
}

const BRIEF = 'BRIEF LEXICAL MORPHOLOGY CODES:';

function brief(name: string, lines: readonly string[], full: number): Brief {
  const start = lines.findIndex(line => line.trim() === BRIEF);
  const table = lines
    .slice(start + 2, full)
    .map(line => line.trimEnd())
    .join('\n')
    .trim();
  if (
    start < 0 ||
    !/^=+$/.test(lines[start + 1]) ||
    !/^Code\tExample in English\tMeaning$/m.test(table)
  )
    throw new OpError('spec', 'No declared table of brief codes', [
      {at: name, detail: BRIEF},
    ]);
  return {
    object: 'brief',
    at: `${name}:${start + 1}`,
    title: BRIEF.slice(0, -1),
    table,
  };
}

function record(lines: readonly string[], at: string): Code {
  const cells = lines.map(line => line.split('\t'));
  const code = cells[0]?.[0] ?? '';
  if (
    lines.length !== 4 ||
    !CODE.test(code) ||
    cells.some((row, i) => row.length !== 2 || !row[1].trim() || (i && row[0]))
  )
    throw new OpError('spec', 'Morphology record outside the declared layout', [
      {at, detail: code || 'code'},
    ]);
  return {
    object: code[0],
    at,
    code,
    lines: cells.map(row => row[1].trim()) as Code['lines'],
  };
}

export function readMorphology(
  name: string,
  title: string,
  bytes: Uint8Array,
): (Brief | Code)[] {
  const lines = text(bytes)
    .replace(/^\uFEFF/, '')
    .split('\n')
    .map(line => line.replace(/\r$/, ''));
  const full = lines.indexOf('FULL MORPHOLOGY CODES:');
  const starts = lines.flatMap((line, i) => (line === '$' ? [i + 1] : []));
  if (!lines[0].startsWith(title) || full < 0 || !(starts[0] > full))
    throw new OpError('spec', 'Input is not the declared morphology file', [
      {at: name, detail: title},
    ]);
  const codes = starts.map((start, i) => {
    // The last record ends at the first blank line; what follows is the provider's working list.
    const end = i + 1 < starts.length ? starts[i + 1] - 1 : start + 4;
    const at = `${name}:${start + 1}`;
    const block = lines.slice(start, end);
    if (i + 1 === starts.length && lines[end]?.trim())
      throw new OpError('spec', 'Last morphology record does not end', [
        {at, detail: 'blank line'},
      ]);
    const working = block.indexOf(WORKING);
    return record(working < 0 ? block : block.slice(0, working), at);
  });
  return [brief(name, lines, full), ...codes];
}

const briefArticle = ({title, table}: Brief, id: string): Rec => ({
  id,
  k: [`subj:${title.toLowerCase()}`],
  h: title,
  b: table,
  by: 'STEP',
});

/** The fields an input element supplies, to compare with the stored article. */
const supplied = (
  row: Brief | Code,
  namespace: string,
  tableId: string,
): Fields =>
  'table' in row
    ? [
        ['id', tableId],
        ['k', ['subj:brief lexical morphology codes']],
        ['h', row.title],
        ['b', row.table],
        ['by', 'STEP'],
      ]
    : [
        ['id', `${namespace}:${row.code}`],
        ['h', row.lines[1]],
        ['b', row.lines[2]],
        ['by', 'STEP'],
        ['el', row.lines[0]],
        ['ex', row.lines[3]],
      ];

export function morphologyAdapter(
  id: string,
  title: string,
  namespace: 'morph-heb' | 'morph-grk',
): Adapter {
  const key = (row: Element) => articleKey(id, row.object);
  const tableId = `note:${id}/brief`;
  return {
    read: inputs =>
      [...inputs].flatMap(([name, bytes]) =>
        readMorphology(name, title, bytes),
      ),
    map(elements) {
      const seen = new Set<string>();
      return [...groupObjects(elements as (Brief | Code)[], key)].map(
        ([object, rows]): Mapped => ({
          key: object,
          records: rows.map(row => {
            if ('table' in row)
              return {form: 'article', record: briefArticle(row, tableId)};
            const {code, at, lines} = row;
            if (seen.has(code))
              throw new OpError('spec', 'Duplicate morphology code', [
                {at, detail: code},
              ]);
            seen.add(code);
            const [el, h, b, ex] = lines;
            return {
              form: 'article',
              record: compact({
                id: `${namespace}:${code}`,
                h,
                b,
                by: 'STEP',
                el,
                ex,
              }),
            };
          }),
        }),
      );
    },
    check(elements, stored, options) {
      return compareObjects(
        groupObjects(elements as (Brief | Code)[], key),
        stored,
        (row, record, items) =>
          compareFields(
            record,
            fieldsWithPreserved(
              record,
              supplied(row, namespace, tableId),
              options?.preserved,
              'by',
            ),
            row.at,
            items,
          ),
      );
    },
  };
}
