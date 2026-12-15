import {createHash} from 'node:crypto';
import {readFileSync, existsSync} from 'node:fs';
import {basename, join, relative, resolve, sep} from 'node:path';
import {filesUnder} from './changed-scope.mjs';
import {DiagnosticError, reportFailure} from './diagnostics.mjs';

try {
  const root = resolve(process.argv[2] ?? '.');
  const sourceRoot = join(root, 'backup/sources');
  const sha = (algorithm, bytes) =>
    createHash(algorithm).update(bytes).digest('hex');
  let incoherent = 0;
  const failures = [];
  for (const path of filesUnder(sourceRoot).filter(p =>
    p.endsWith('/manifest.json'),
  )) {
    try {
      const manifest = JSON.parse(readFileSync(path, 'utf8'));
      if (typeof manifest.valuable !== 'boolean')
        throw new DiagnosticError('Invalid manifest');
      if (!manifest.valuable) continue;
      const source = resolve(path, '..');
      for (const item of [
        ...manifest.inputs,
        ...manifest.basis,
        ...(manifest.accepted?.basis ?? []),
      ]) {
        const file = resolve(root, item.key);
        if (
          !file.startsWith(join(source, 'inputs') + sep) ||
          !existsSync(file) ||
          sha('sha256', readFileSync(file)) !== item.sha256
        )
          throw new DiagnosticError('Input mismatch');
      }
      const prepared = join(source, 'prepared');
      const objects = filesUnder(prepared);
      if (!manifest.accepted) {
        if (objects.length)
          throw new DiagnosticError('Unexpected prepared objects');
        continue;
      }
      const hash = createHash('sha256');
      for (const object of objects)
        hash.update(
          relative(prepared, object) +
            ' ' +
            sha('md5', readFileSync(object)) +
            '\n',
        );
      if (hash.digest('hex') !== manifest.accepted.prepared)
        throw new DiagnosticError('Prepared mismatch');
    } catch (error) {
      incoherent++;
      const reason =
        error instanceof DiagnosticError
          ? error.message
          : error instanceof SyntaxError
            ? 'Invalid manifest JSON'
            : 'Unreadable or invalid source records';
      // The source directory name identifies the source; anything unusual stays unnamed.
      const id = basename(resolve(path, '..'));
      failures.push({
        source: /^[A-Za-z0-9._-]{1,80}$/.test(id) ? id : 'unlisted',
        reason,
      });
    }
  }
  console.log('incoherent ' + incoherent);
  if (incoherent) {
    console.log(JSON.stringify({coherenceFailures: failures}));
    process.exitCode = 1;
  }
} catch (error) {
  reportFailure(
    'backup coherence',
    'read backup scope',
    error,
    'coherence unverified; no upload',
  );
}
