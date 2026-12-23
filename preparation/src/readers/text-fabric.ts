/** Reader of Text-Fabric node features (`.tf`), as published by CenterBLC. */
import {OpError} from '../errors.ts';

const bad = (name: string, line: number, detail: string) =>
  new OpError('spec', 'Text-Fabric line outside the layout', [
    {at: `${name}:${line}`, detail},
  ]);

const NODES = /^([1-9]\d*)(?:-([1-9]\d*))?$/;

/** The nodes a data line covers, and its value. A line without a node follows the previous one. */
function dataLine(
  name: string,
  at: number,
  line: string,
  next: number,
): {from: number; to: number; value: string} {
  const cells = line.split('\t');
  if (line.includes('\\')) throw bad(name, at, 'escaped value');
  if (cells.length === 1) return {from: next, to: next, value: cells[0]};
  const nodes = cells.length === 2 ? NODES.exec(cells[0]) : null;
  if (!nodes) throw bad(name, at, 'node specification');
  const from = Number(nodes[1]);
  const to = Number(nodes[2] ?? nodes[1]);
  if (from < next || to < from) throw bad(name, at, 'node order');
  return {from, to, value: cells[1]};
}

/**
 * One node feature as values by node number: `@` metadata, a blank line, then
 * one value a line for the next node, or `node<TAB>value` and
 * `from-to<TAB>value`. Nodes without a value are absent or empty.
 */
export function readFeature(name: string, bytes: Uint8Array): string[] {
  const lines = new TextDecoder('utf-8', {fatal: true})
    .decode(bytes)
    .split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  const start = lines.indexOf('') + 1;
  if (
    lines[0] !== '@node' ||
    !start ||
    lines.slice(0, start - 1).some(line => !line.startsWith('@'))
  )
    throw bad(name, 1, 'not a node feature');
  const values: string[] = [];
  let next = 1;
  for (let i = start; i < lines.length; i++) {
    const {from, to, value} = dataLine(name, i + 1, lines[i], next);
    for (; next < from; next++) values[next] = '';
    for (; next <= to; next++) values[next] = value;
  }
  return values;
}
