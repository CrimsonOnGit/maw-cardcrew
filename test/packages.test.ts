import { deepEqual, equal, notEqual, ok } from 'node:assert/strict';
import { describe, test } from 'node:test';
import { markOf, packagesIn } from '../src/coordinator/packages.ts';
import { isPackageList, isProtected } from '../src/shared/paths.ts';
import { Project } from './repo.ts';

describe('packages in a list', () => {
  test('package.json: whatever is installed from it, with its version', () => {
    const text = JSON.stringify({
      name: 'x',
      version: '2.0.0',
      scripts: { test: 'node --test' },
      dependencies: { a: '1.0.0' },
      devDependencies: { b: '^2' },
      optionalDependencies: { c: 'github:c/c' },
      peerDependencies: { d: '*' },
      overrides: { a: { e: '3' } },
      engines: { node: '>=24' },
    });
    deepEqual(packagesIn('web/package.json', text), ['a 1.0.0', 'b ^2', 'c github:c/c', 'd *', 'overrides {"a":{"e":"3"}}']);
    deepEqual(packagesIn('package.json', '{"name": "x", "scripts": {"test": "x"}, "dependencies": {}}'), []);
    deepEqual(packagesIn('package.json', '\ufeff{}'), []);
    deepEqual(packagesIn('package.json', '{"packageManager": "pnpm@11.0.0", "pnpm": {"overrides": {"a": "2"}}}'), [
      'packageManager pnpm@11.0.0',
      'pnpm {"overrides":{"a":"2"}}',
    ]);
  });
  test('what npm runs by itself while installing counts too', () => {
    deepEqual(packagesIn('package.json', '{"scripts": {"postinstall": "node x.js", "test": "x"}}'), ['postinstall: node x.js']);
  });
  test('package-lock.json, new and old', () => {
    const packages = {
      '': { name: 'x', dependencies: { a: '1' } },
      'node_modules/a': { version: '1.0.0', resolved: 'https://r/a.tgz', integrity: 'sha512-A', dev: true },
    };
    deepEqual(packagesIn('package-lock.json', JSON.stringify({ lockfileVersion: 3, packages })), ['node_modules/a 1.0.0 https://r/a.tgz sha512-A']);
    deepEqual(packagesIn('package-lock.json', JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'x' } } })), []);
    deepEqual(packagesIn('npm-shrinkwrap.json', JSON.stringify({ lockfileVersion: 1, dependencies: { a: { version: '1.0.0' } } })), ['a {"version":"1.0.0"}']);
  });
  test('lists with one package per line', () => {
    deepEqual(packagesIn('requirements-dev.txt', '# tools\r\n\r\npytest==9.0  # tests\r\n -r other.txt\n'), ['pytest==9.0', '-r other.txt']);
    deepEqual(packagesIn('requirements.txt', '\n# nothing yet\n'), []);
  });
  test('pyproject.toml only if it names any', () => {
    deepEqual(packagesIn('pyproject.toml', '[project]\nname = "x"\nversion = "1"\n'), []);
    deepEqual(packagesIn('pyproject.toml', '[project]\ndependencies = [\n  "rich"\n]\n'), ['[project]', 'dependencies = [', '"rich"', ']']);
    deepEqual(packagesIn('pyproject.toml', '[project]\nname = "x"\nrequires-python = ">=3.14"\ndependencies = []\n'), [], 'a new project');
    equal(packagesIn('pyproject.toml', '[build-system]\nrequires = ["setuptools"]\n').length, 2);
  });
  test('what is not understood counts as it stands, so that nothing slips through', () => {
    deepEqual(packagesIn('package.json', '{ broken'), ['{ broken']);
    deepEqual(packagesIn('package.json', '["x"]'), ['["x"]']);
    deepEqual(packagesIn('Cargo.toml', '[dependencies]\nserde = "1"\n'), ['[dependencies]', 'serde = "1"']);
    deepEqual(packagesIn('uv.lock', 'source = "git+https://h/x #1"\n'), ['source = "git+https://h/x #1"'], 'only pip has comments here');
    deepEqual(packagesIn('bun.lockb', 'a\0b'), ['a\0b']);
    deepEqual(packagesIn('yarn.lock', ' \n'), []);
  });
});

test('when the packages have to be installed again', async () => {
  const list = { name: 'x', version: '1.0.0', workspaces: ['packages/*'], bin: { x: 'x.js' }, scripts: { test: 'x' }, dependencies: { a: '1.0.0' } };
  const p = await Project.make({ files: { 'package.json': JSON.stringify(list) } });
  try {
    const at = async (more: object): Promise<string> => markOf(p.vault, await p.commit({ 'package.json': JSON.stringify({ ...list, ...more }) })),
      before = await markOf(p.vault, await p.vault.main());
    for (const more of [{ dependencies: { a: '2.0.0' } }, { name: 'y' }, { workspaces: ['parts/*'] }, { bin: { y: 'x.js' } }])
      notEqual(await at(more), before, JSON.stringify(more));
    for (const more of [{ version: '2.0.0' }, { scripts: { test: 'y' } }]) equal(await at(more), before, JSON.stringify(more));
  } finally {
    await p.end();
  }
});

test('which files are package lists', () => {
  for (const file of ['package.json', 'web/Package.json', 'requirements-dev.txt', 'Cargo.lock', 'src/App.csproj', 'Packages/manifest.json']) {
    ok(isPackageList(file), file);
    ok(isProtected(file), file);
  }
  for (const file of ['AGENTS.md', '.github/x.yml', 'src/package.js', 'my-package.json', 'node_modules/x/package.json', 'a\nb/package.json'])
    ok(!isPackageList(file), file);
});
