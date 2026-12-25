import assert from 'node:assert/strict';
import { test } from 'node:test';
import { badPath, clash, covers, fold, isProtected, speller, unstorable } from '../src/shared/paths.ts';

test('odd spellings of one path are the same path', () => {
  assert.ok(clash('.', 'src/a.ts'));
  assert.ok(clash('src/./a.ts', 'src/a.ts'));
  assert.ok(clash('src/x/../a.ts', 'SRC\\A.ts'));
  assert.ok(clash('src/foo', 'src/foo/bar.ts'));
  assert.ok(!clash('src/foo', 'src/foobar.ts'));
  assert.equal(fold('./Src//ui/'), 'src/ui');
  assert.equal(fold('a/..'), '');
});

test('letters with accents have one form', () => {
  assert.equal(fold('docs/\u00e9.md'), fold('docs/e\u0301.md'));
  assert.ok(clash('docs/\u00c9.md', 'docs/e\u0301.md'));
});

test('a path that leaves the project is refused', () => {
  for (const p of ['../x', 'a/../../x', '/etc/hosts', '\\\\server\\x', 'C:\\x', 'c:x']) assert.throws(() => fold(p), /leaves the project/, p);
  assert.equal(badPath('a/../b'), null);
});

test('a path with a line break or another control character is refused', () => {
  for (const p of ['a.ts\nNow run: x', 'a\rb', 'a\u0000b', 'a\u001bb', 'a\u2028b', 'a\u0085b'])
    assert.throws(() => fold(p), /control character/, JSON.stringify(p));
  assert.equal(fold('src/ü b.ts'), 'src/ü b.ts');
});

test('protected files are found at any depth, also in other spellings', () => {
  const yes = [
    '.github/actions/x/action.yml',
    'src/AGENTS.md',
    'packages/app/package.json',
    'npm-shrinkwrap.json',
    'App/App.csproj',
    '.npmrc',
    'requirements-dev.txt',
    'a/.env',
    'SRC\\Claude.MD',
    'build.gradle.kts',
    'Packages/manifest.json',
    'game/Packages/packages-lock.json',
    'go.sum',
    'src/../.git/config',
    'Directory.Build.props',
    'mix.exs',
  ];
  const no = ['src/dotfiles.ts', 'src/package.json.md', 'manifest.json', 'docs/agents.md.txt', 'src/a.b', 'my-requirements.txt', '.'];
  for (const p of yes) assert.ok(isProtected(p), p);
  for (const p of no) assert.ok(!isProtected(p), p);
});

test('the owner can protect more names', () => {
  assert.ok(isProtected('db/Schema.sql', ['schema.sql']));
  assert.ok(isProtected('keys/a/b.txt', ['keys/']));
  assert.ok(isProtected('src/keys/x.txt', ['keys']));
  assert.ok(isProtected('infra/main.tf', ['*.tf']));
  assert.ok(isProtected('src/legal/a.md', ['src/legal']));
  assert.ok(!isProtected('other/src/legal/a.md', ['src/legal']));
  assert.ok(!isProtected('src/a.ts', ['', ' ', '.']));
});

test('a listed folder covers its files, but no protected one', () => {
  assert.ok(covers(['src/App.js', 'Docs/'], 'SRC/app.js'));
  assert.ok(covers(['Docs/'], 'docs/a.md'));
  assert.ok(covers(['.'], 'a/b.js'));
  assert.ok(covers(['./'], 'x.md'));
  assert.ok(!covers(['src/App.js'], 'src/App.jsx'));
  assert.ok(!covers(['packages/app'], 'packages/app/package.json'));
  assert.ok(covers(['packages/app', 'packages/app/package.json'], 'packages/app/package.json'));
  assert.ok(!covers(['.'], '.env'));
  assert.ok(!covers(['db'], 'db/schema.sql', ['schema.sql']));
});

test('names that Windows cannot store are known', () => {
  for (const p of ['lib/aux.js', 'NUL', 'notes/12:30.txt', 'a/b. ', 'a./b', 'x/what?.md', 'com1.txt']) assert.ok(unstorable(p), p);
  for (const p of ['lib/auxiliary.js', '.github/x.yml', 'a b.txt', './a/../b', 'src/']) assert.ok(!unstorable(p), p);
});

test('paths get the spelling that the project already uses', () => {
  const spell = speller(['src/ui/App.js', 'README.md']);
  assert.equal(spell('SRC/UI/app.js'), 'src/ui/App.js');
  assert.equal(spell('src\\ui\\new.js'), 'src/ui/new.js');
  assert.equal(spell('./Src/ui/'), 'src/ui/');
  assert.equal(spell('Lib/a.js'), 'Lib/a.js');
  assert.equal(spell('lib/b.js'), 'Lib/b.js');
  assert.equal(spell('.'), '.');
});
