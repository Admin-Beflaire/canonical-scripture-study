import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';

export function filesUnder(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, {withFileTypes: true})
    .flatMap(entry =>
      entry.isDirectory()
        ? filesUnder(join(dir, entry.name))
        : [join(dir, entry.name)],
    )
    .sort();
}

export function selectScopes(paths, workspaces) {
  const full = paths.some(
    p =>
      /^(package(-lock)?\.json|\.nvmrc|tsconfig\.base\.json)$/.test(p) ||
      p.startsWith('.github/') ||
      p.startsWith('scripts/'),
  );
  const selected = new Set(
    workspaces
      .filter(w => full || paths.some(p => p.startsWith(w.path + '/')))
      .map(w => w.name),
  );
  let changed = true;
  while (changed) {
    changed = false;
    for (const w of workspaces) {
      if (!selected.has(w.name) && w.dependencies.some(d => selected.has(d))) {
        selected.add(w.name);
        changed = true;
      }
    }
  }
  return {
    workspaces: workspaces.filter(w => selected.has(w.name)).map(w => w.path),
    terraform: ['github', 'instance'].filter(
      root =>
        full || paths.some(p => p.startsWith('infra/terraform/' + root + '/')),
    ),
    migrations: ['text', 'saids', 'control'].filter(
      db =>
        full ||
        paths.some(
          p => p.startsWith('migrations/' + db + '/') && p.endsWith('.sql'),
        ),
    ),
    contract: paths.some(
      p =>
        p.startsWith('packages/contracts/src/data/') ||
        /^migrations\/(text|saids)\/.*\.sql$/.test(p),
    ),
  };
}

export function readWorkspaces() {
  const roots = ['apps', 'packages']
    .flatMap(dir => readdirSync(dir).map(name => join(dir, name)))
    .concat('preparation');
  return roots
    .filter(p => existsSync(join(p, 'package.json')))
    .map(path => {
      const pkg = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'));
      return {
        path,
        name: pkg.name,
        dependencies: Object.keys({
          ...pkg.dependencies,
          ...pkg.devDependencies,
          ...pkg.peerDependencies,
        }),
      };
    });
}

if (process.argv[1]?.endsWith('/changed-scope.mjs')) {
  const base = process.env.BASE_SHA;
  if (!/^[a-f0-9]{40}$/.test(base ?? '')) throw new Error('Invalid base SHA');
  const mergeBase = execFileSync('git', ['merge-base', base, 'HEAD'], {
    encoding: 'utf8',
  }).trim();
  const paths = execFileSync(
    'git',
    ['diff', '--name-only', '-z', mergeBase, 'HEAD'],
    {encoding: 'utf8'},
  )
    .split('\0')
    .filter(Boolean);
  console.log(JSON.stringify(selectScopes(paths, readWorkspaces())));
}
