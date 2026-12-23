/** MACULA Hebrew adapter: see spec.md in this directory. */
import {OpError} from '../../src/errors.ts';
import {syntaxAdapter} from '../../src/common/syntax.ts';
import {zipMembers} from '../../src/readers/zip.ts';

const ARCHIVE = 'macula-hebrew.zip';
const FILE = /^[^/]+\/WLC\/lowfat\/(\d\d-\w{3}-\d{3}-lowfat\.xml)$/;

export const adapter = syntaxAdapter('macula-hebrew', function* (inputs) {
  const archive = inputs.get(ARCHIVE);
  if (!archive) throw new OpError('input', `Missing input ${ARCHIVE}`);
  const files = [...zipMembers(archive, ARCHIVE)]
    .map(([member, data]) => [FILE.exec(member)?.[1] ?? '', data] as const)
    .filter(([name]) => name)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  // One file at a time: together they are 400 MB.
  for (const [name, data] of files) yield [name, data()] as const;
});
