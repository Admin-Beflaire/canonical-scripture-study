import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {relative} from 'node:path';
import {filesUnder} from './changed-scope.mjs';

const root = 'packages/contracts/src/data';
const files = filesUnder(root);
if (!files.length) throw new Error('Data contract files are missing');
const hash = createHash('sha256');
for (const path of files) {
  hash.update(relative(root, path) + '\n');
  hash.update(readFileSync(path));
}
const digest = hash.digest('hex');
const migrations = db =>
  filesUnder('migrations/' + db).filter(p => p.endsWith('.sql'));
// The digest is introduced with the first Data migrations.
if (!['text', 'saids'].some(db => migrations(db).length)) {
  console.log('No Data migrations yet; digest not enforced');
  process.exit(0);
}
for (const db of ['text', 'saids']) {
  const latest = migrations(db).at(-1);
  if (
    !latest ||
    !readFileSync(latest, 'utf8')
      .trimEnd()
      .endsWith('-- data-contract ' + digest)
  ) {
    throw new Error('Data contract migration mismatch: ' + db);
  }
}
console.log('Data contract verified');
