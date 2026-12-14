import {createHash} from 'node:crypto';
import {readFileSync, existsSync} from 'node:fs';
import {join, relative, resolve, sep} from 'node:path';
import {filesUnder} from './changed-scope.mjs';

const root = resolve(process.argv[2] ?? '.');
const sourceRoot = join(root, 'backup/sources');
const sha = (algorithm, bytes) => createHash(algorithm).update(bytes).digest('hex');
let incoherent = 0;
for (const path of filesUnder(sourceRoot).filter(p => p.endsWith('/manifest.json'))) {
  try {
    const manifest = JSON.parse(readFileSync(path, 'utf8'));
    if (typeof manifest.valuable !== 'boolean') throw new Error('Invalid manifest');
    if (!manifest.valuable) continue;
    const source = resolve(path, '..');
    for (const item of [...manifest.inputs, ...manifest.basis, ...(manifest.accepted?.basis ?? [])]) {
      const file = resolve(root, item.key);
      if (!file.startsWith(join(source, 'inputs') + sep) || !existsSync(file) || sha('sha256', readFileSync(file)) !== item.sha256) throw new Error('Input mismatch');
    }
    const prepared = join(source, 'prepared');
    const objects = filesUnder(prepared);
    if (!manifest.accepted) {
      if (objects.length) throw new Error('Unexpected prepared objects');
      continue;
    }
    const hash = createHash('sha256');
    for (const object of objects) hash.update(relative(prepared, object) + ' ' + sha('md5', readFileSync(object)) + '\n');
    if (hash.digest('hex') !== manifest.accepted.prepared) throw new Error('Prepared mismatch');
  } catch {
    incoherent++;
  }
}
console.log('incoherent ' + incoherent);
if (incoherent) process.exitCode = 1;
