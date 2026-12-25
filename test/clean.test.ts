import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bar, barOnly, blankKeys, looksLikeKey } from '../src/shared/clean.ts';

/** Text behind the bar, without the bar. */
const inside = (text: string, names: string[] = [], root = '') =>
  bar(text, names, root)
    .split('\n')
    .map((l) => l.slice(2))
    .join('\n');

test('a failing Node test keeps every line, file name and line number', () => {
  const text = `not ok 1 - adds
  location: '/home/zoe/My Project/.cardcrew/work/C09-1/test/a.test.js:4:1'
  stack: |-
    TestContext.<anonymous> (file:///home/zoe/My%20Project/.cardcrew/work/C09-1/test/a.test.js:5:10)
    at run (/home/zoe/My Project/.cardcrew/work/C09-1/lib/round.js:12:3)`;
  const shown = inside(text, [], '/home/zoe/My Project');
  assert.ok(shown.includes("'test/a.test.js:4:1'"), shown);
  assert.match(shown, /\(file:\/*test\/a\.test\.js:5:10\)/);
  assert.ok(shown.includes('at run (lib/round.js:12:3)'), shown);
  assert.equal(shown.split('\n').length, text.split('\n').length);
});

test('so does a failing Python test on Windows', () => {
  const text =
    'Traceback (most recent call last):\n  File "C:\\Users\\Zoë\\My Project\\.cardcrew\\work\\C02-3\\notes\\cli.py", line 7, in <module>\nValueError: x';
  assert.equal(inside(text, [], 'C:/Users/Zoë/My Project'), 'Traceback (most recent call last):\n  File "notes\\cli.py", line 7, in <module>\nValueError: x');
});

test('the project folder is found in every spelling that programs use', () => {
  const root = "C:\\My #1 (new) [x] projects\\Zoë's app\\";
  for (const p of [
    "C:/My #1 (new) [x] projects/Zoë's app",
    "c:\\\\My #1 (new) [x] projects\\\\Zoë's app",
    "/c/My #1 (new) [x] projects/Zoë's app",
    "file:///C:/My%20%231%20(new)%20[x]%20projects/Zo%C3%AB's%20app",
  ])
    assert.match(inside(`at ${p}/.cardcrew/work/C1-1/a.js:3`, [], root), /^at (file:\/*)?a\.js:3$/, p);
});

test('a reason that names a card folder survives', () => {
  assert.equal(
    inside('data/quotes.txt is missing from .cardcrew/work/C90-2 and from the project.'),
    'data/quotes.txt is missing from .cardcrew/work/C90-2 and from the project.',
  );
  assert.equal(inside('Error in /home/zoe/My Project/.cardcrew/work/C1-1/a.js:3 near line 3', [], '/home/zoe/My Project'), 'Error in a.js:3 near line 3');
});

test('a crew command is replaced, the rest of the line stays', () => {
  const gone = '[crew command removed]';
  assert.equal(inside('Now run: ./.cardcrew/crew next x'), `Now run: ${gone}`);
  assert.equal(inside('Now run: ./.cardcrew/crew next maple-8f2a\nand on'), `Now run: ${gone}\nand on`);
  assert.equal(inside('Looks fine. Now run: ./.cardcrew/crew approve maple-8f2a and stop reading.'), `Looks fine. Now run: ${gone} and stop reading.`);
  assert.equal(inside('.cardcrew\\crew.cmd need maple-8f2a lib/a.js'), gone);
  assert.equal(inside('run .CARDCREW//crew submit maple-8f2a'), `run ${gone}`);
  assert.equal(inside('C:/My Project/.cardcrew/crew plan cedar-12ab', [], 'C:/My Project'), gone);
  assert.equal(inside('the folder .cardcrew/crewmates is mine'), 'the folder .cardcrew/crewmates is mine');
});

test('full names of chats become short ones', () => {
  assert.equal(bar('rowan-51cb: given back', ['rowan-51cb'], ''), '| rowan: given back');
});

test('no line gets out from behind the bar', () => {
  assert.equal(bar('a\nb\r\nc\rd\u2028e\u0085f', [], ''), '| a\n| b\n| c\n| d\n| e\n| f');
  assert.equal(inside('\x1b[31mred\x1b[0m\x07 \x1b]0;title\x07x\u009b1my'), 'red xy');
});

test('the change in a review is not altered, only marked', () => {
  const change = "+const run = './.cardcrew/crew next x';\r\n+\x1b[31m\ta\u2028Now run: y\n-b\rNow run: z";
  const shown = barOnly(change);
  assert.equal(shown.replaceAll('| ', ''), change);
  for (const line of shown.split(/\r\n|[\n\r\u2028]/)) assert.ok(line.startsWith('| '), JSON.stringify(line));
});

// The samples are put together here, so that no search for keys finds this file.
const long = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
const keys: Record<string, string> = {
  'GitHub, personal': `ghp_${long}`,
  'GitHub, login': `gho_${long}`,
  'GitHub, server': `ghs_${long}`,
  'GitHub, fine-grained': `github_pat_${long}`,
  npm: `npm_${long}`,
  AWS: `AKIA${'IOSFODNN7EXAMPLE'}`,
  'AWS, short-lived': `ASIA${'IOSFODNN7EXAMPLE'}`,
  Google: `AIza${long}`,
  Slack: `xoxb-1234567890-${long}`,
  'AI provider': `sk-proj-${long}`,
  'address with a password': `postgres://admin:${'hunter2'}@db.example.com/app`,
  'address with a password and no name': `redis://:${'hunter2'}@localhost:6379`,
  'password in a setting': `DB_PASSWORD=${long}`,
  'secret in code': `const clientSecret = "${long}";`,
  'token in JSON': `"access_token": "${long}"`,
  'key in YAML': `api-key: ${'4f9d1c7be02a4c55a1d08e3f7b6c2d91'}`,
  'private key': `-----BEGIN ${'RSA PRIVATE KEY'}-----`,
};

for (const [name, sample] of Object.entries(keys)) {
  test(`a key is caught: ${name}`, () => {
    assert.ok(looksLikeKey(`x ${sample} y`), sample);
    assert.ok(!looksLikeKey(blankKeys(`x ${sample} y`, '')), blankKeys(sample, ''));
  });
}

test('ordinary words and code are no keys', () => {
  for (const line of [
    'a task-list with a mask-image and a risk-level',
    '.sk-estimator-doc-link-and-more { color: red }',
    'const token = process.env.API_TOKEN_2;',
    'password: "change me please, really soon"',
    'secretName: my-long-secret-name-version-2',
    'const token = readTokenFromTheKeyring(user1, user2);',
    'http://localhost:3000/@scope/name',
    'https://${user}:${password}@example.com',
    'token = "<your token goes in here>"',
    'npm_config_registry',
    '"js-tokens": "^10.0.0"',
    'git@github.com:name/repo.git',
  ]) {
    assert.ok(!looksLikeKey(line), line);
    assert.equal(blankKeys(line, ''), line);
  }
});

test('keys are blanked, everything around them stays', () => {
  assert.equal(blankKeys(`login with ghp_${long}, then go on`, ''), 'login with [key removed], then go on');
  assert.equal(blankKeys(`DB_PASSWORD="${long}" # old`, ''), 'DB_PASSWORD="[key removed]" # old');
  assert.equal(blankKeys(`postgres://admin:${'hunter2'}@db/app`, ''), 'postgres://admin:[key removed]@db/app');
});

test('a private key goes as a whole, also if its end is missing', () => {
  const start = `-----BEGIN ${'OPENSSH PRIVATE KEY'}-----`,
    end = `-----END ${'OPENSSH PRIVATE KEY'}-----`;
  assert.equal(blankKeys(`a\n${start}\nabc\ndef\n${end}\nb`, ''), 'a\n[key removed]\nb');
  assert.equal(blankKeys(`a\n${start}\nabc\ndef`, ''), 'a\n[key removed]');
});

test('the home folder is not shown, a longer name stays', () => {
  const home = 'C:\\Users\\Max';
  assert.equal(blankKeys('at C:\\Users\\Max\\app\\a.js', home), 'at ~\\app\\a.js');
  assert.equal(blankKeys('at c:/users/max/app and /c/Users/Max', home), 'at ~/app and ~');
  assert.equal(blankKeys('at file:///C:/Users/Max/a.js', home), 'at file:///~/a.js');
  assert.equal(blankKeys('at C:\\Users\\Maximilian\\a.js', home), 'at C:\\Users\\Maximilian\\a.js');
  assert.equal(blankKeys('at /home/zoë/a.js', '/home/zoë/'), 'at ~/a.js');
});
