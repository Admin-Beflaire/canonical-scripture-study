/** Reader of the CATSS Parallel files (`.par`): lines of a Hebrew and a Greek column under verse headings. */
import {OpError} from '../../src/errors.ts';
import {COLUMNS, HEADINGS} from './files.ts';
import type {ParallelFile} from './files.ts';

/** One aligned line, with its columns as supplied apart from layout. */
export interface Row {
  line: number;
  hebrew: string;
  greek: string;
}

/** The rows under one heading; `heading` is as supplied. */
export interface Passage {
  heading: string;
  chapter: number;
  verse: number;
  rows: Row[];
}

const fail = (file: string, line: number, detail: string) =>
  new OpError('spec', 'CATSS line outside the layout', [
    {at: `${file}:${line}`, detail},
  ]);

const HEADING = /^ ?([1-4]?[A-Z1-4/][A-Za-z0-9/]*) (?:(\d+):)?(\d+)$/;
/** An escape sequence and a deleted character that editing left in two lines. */
// eslint-disable-next-line no-control-regex
const EDITING = /\u001b\[?|\u007f/g;
/** The documented mark of an asterisked passage, used once; the files else write `{---%}`. */
const ASTERISK = ['{#}', '{---%}'] as const;
const layout = (text: string) => text.trim().replace(/\s+/g, ' ');

/** The columns of a line, or `undefined` for the rest of a line that was broken in two. */
function columns(
  name: string,
  line: number,
  text: string,
): [string, string] | undefined {
  const start = COLUMNS[name]?.[line];
  if (start !== undefined) {
    const at = text.lastIndexOf(` ${start}`);
    if (at < 0 || text.includes('\t')) throw fail(name, line, 'columns');
    return [text.slice(0, at), text.slice(at)];
  }
  const cells = text.split('\t');
  if (cells.length === 1) return undefined;
  // A second tab stands before the reference of a retroversion.
  if (cells.length === 3 && /^<[\d.]+>$/.test(cells[1]))
    return [`${cells[0]} ${cells[1]}`, cells[2]];
  if (cells.length !== 2) throw fail(name, line, `${cells.length} columns`);
  return [cells[0], cells[1]];
}

/** `#` at the end of a cell that runs on in the next line, before a verse number if there is one. */
const RUNS_ON = /\s*#"?(?=(?: \[[^\]]*\])?$)/;
const CONTINUES = /^#\s*|\s*#$/;

/**
 * A long cell runs on in the next line: `#` closes it, and `#` stands in the
 * other column of the line that follows. Some places lack one of the two.
 */
function joinCells(rows: readonly Row[]): Row[] {
  const result: Row[] = [];
  let running = false;
  for (const row of rows) {
    const last = result.at(-1);
    const next = RUNS_ON.test(row.hebrew) || RUNS_ON.test(row.greek);
    if (last && (running || /^#/.test(row.hebrew) || /^#/.test(row.greek))) {
      const join = (before: string, after: string) =>
        layout(
          `${before.replace(RUNS_ON, '')} ${after.replace(CONTINUES, '')}`,
        );
      last.hebrew = join(last.hebrew, row.hebrew);
      last.greek = join(last.greek, row.greek);
      running = next && row.hebrew !== '#' && row.greek !== '#';
    } else {
      result.push({...row});
      running = next;
    }
  }
  return result;
}

interface State {
  passages: Passage[];
  /** The Hebrew beginning of a line that was broken in two. */
  begun: string;
}

/** The passage a heading opens, continued when the heading repeats it; `null` for a stray heading. */
function open(
  file: ParallelFile,
  state: State,
  line: number,
  supplied: string,
  corrected: string | null | undefined,
): void {
  if (corrected === null) return;
  if (state.begun) throw fail(file.name, line, 'broken line');
  if (corrected === 'omit') {
    state.passages.push({heading: '', chapter: 0, verse: 0, rows: []});
    return;
  }
  const numbers = (corrected ?? supplied).split(':').map(Number);
  const [chapter, verse] = file.native
    ? file.native(numbers[0], numbers[1])
    : numbers;
  const last = state.passages.at(-1);
  if (last?.chapter === chapter && last.verse === verse) return;
  state.passages.push({
    heading: `${file.code} ${corrected ?? supplied}`,
    chapter,
    verse,
    rows: [],
  });
}

function addRow(
  file: ParallelFile,
  state: State,
  line: number,
  text: string,
  next: string,
): void {
  const rows = state.passages.at(-1)?.rows;
  if (!rows) throw fail(file.name, line, 'line before the first heading');
  const cells = columns(file.name, line, text);
  const last = rows.at(-1);
  if (cells) {
    rows.push({line, hebrew: state.begun + cells[0], greek: cells[1]});
    state.begun = '';
  } else if (next.startsWith('PS')) state.begun += text.trim();
  else if (last && !state.begun) last.greek += text;
  else throw fail(file.name, line, 'broken line');
}

/** The passages of one file, in its order. */
export function readParallel(file: ParallelFile, bytes: Uint8Array): Passage[] {
  const lines = new TextDecoder('utf-8', {fatal: true})
    .decode(bytes)
    .split('\n')
    .map(line => line.replace(EDITING, '').replace(/\r$/, ''));
  const state: State = {passages: [], begun: ''};
  const corrections = HEADINGS[file.name] ?? {};
  lines.forEach((text, i) => {
    const line = i + 1;
    const heading = HEADING.exec(text.trimEnd());
    const corrected = corrections[line];
    if (heading) {
      if (heading[1] !== file.code) throw fail(file.name, line, 'heading');
      const supplied = `${heading[2] ?? file.chapter ?? 1}:${heading[3]}`;
      open(file, state, line, supplied, corrected);
      return;
    }
    if (corrected) open(file, state, line, corrected, corrected);
    if (text.trim()) addRow(file, state, line, text, lines[i + 1] ?? '');
  });
  const passages = state.passages.filter(passage => passage.heading);
  for (const passage of passages)
    passage.rows = joinCells(
      passage.rows.map(row => ({
        line: row.line,
        hebrew: layout(row.hebrew),
        greek: layout(row.greek).replace(...ASTERISK),
      })),
    );
  return passages;
}
