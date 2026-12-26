// `look`: a chat uses the project in a real browser, and reads what a person would see.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { browserOf } from '../src/look/chrome.ts';
import { addressIn } from '../src/look/look.ts';
import { stepIn } from '../src/look/steps.ts';

const TOOL = fileURLToPath(new URL('../src/cli/look.ts', import.meta.url));
const SHOP = `<!doctype html><title>Shop</title><style>
  body { margin: 0; font: 16px sans-serif } .name { width: 60px; overflow: hidden; white-space: nowrap }
  #lid { position: absolute; left: 300px; top: 0; width: 200px; height: 100px; background: red } #under { position: absolute; left: 320px; top: 20px }
  #sign { position: absolute; left: 1250px; top: 200px; width: 90px }</style>
  <p>Coins: <b id=n>0</b></p><button onclick="n.textContent = Number(n.textContent) + 5">Buy a tank</button><p>Buy a tank and see it drive over them.</p>
  <input id=who aria-label=Who><button onclick="done.textContent = 'Hello ' + who.value">Greet</button><p id=done></p>
  <div class=name>Machine gunner</div><button id=under>Under it</button><div id=lid></div><button id=sign>A sign</button>
  <script>addEventListener('keydown', (e) => e.key === 'b' && (n.textContent = 'b'))</script>`;

interface Ran {
  text: string;
  code: number | null;
  dir: string;
}
/** Starts it like a chat does, in a folder of its own. pages: what the server says for each path. */
async function looking(
  work: (run: (...words: string[]) => Promise<Ran>, port: number) => Promise<void>,
  pages: Record<string, string> = { '/': SHOP },
): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), 'crew-browse-')),
    server = createServer(
      ({ url = '/' }, answer) => void answer.writeHead(pages[url] === undefined ? 404 : 200, { 'content-type': 'text/html' }).end(pages[url]),
    );
  await new Promise<void>((done) => server.listen(0, () => done()));
  const run = (...words: string[]): Promise<Ran> =>
    new Promise((done, fail) => {
      const child = spawn(process.execPath, [TOOL, ...words], { cwd: dir, windowsHide: true });
      let text = '';
      for (const stream of [child.stdout, child.stderr]) stream.on('data', (part: Buffer) => (text += part.toString()));
      child.on('error', fail).on('close', (code) => done({ text: text.replaceAll('\r\n', '\n'), code, dir }));
    });
  try {
    await work(run, (server.address() as AddressInfo).port);
  } finally {
    server.closeAllConnections();
    server.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

test('the steps, and what is wrong with a word that is none', () => {
  deepEqual(stepIn('click Buy a tank'), { do: 'click', text: 'Buy a tank' });
  deepEqual(stepIn('click #shop .buy'), { do: 'click', selector: '#shop .buy' });
  deepEqual(stepIn(' click 400, 300 '), { do: 'click', at: { x: 400, y: 300 } });
  deepEqual(stepIn('wait 2s'), { do: 'wait', seconds: 2 });
  deepEqual(stepIn('size 1024x700'), { do: 'size', width: 1024, height: 700 });
  deepEqual(stepIn('picture ../the shop.png'), { do: 'picture', name: '-the-shop' });
  deepEqual(stepIn('picture'), { do: 'picture', name: 'picture' });
  deepEqual(stepIn('js a.b("x y")'), { do: 'js', what: 'a.b("x y")' });
  equal(stepIn('wait 900'), '"wait" needs a number of seconds, at most 60');
  equal(stepIn('jump up'), '"jump up" is no step');
});

test('an address may be short, or a file', () => {
  equal(addressIn('http://localhost:3000/a', '/'), 'http://localhost:3000/a');
  equal(addressIn('3000', '/'), 'http://localhost:3000');
  equal(addressIn('localhost:3000', '/'), 'http://localhost:3000');
  match(addressIn(path.basename(TOOL), path.dirname(TOOL)), /^file:\/\/\/.*\/look\.ts$/);
});

test('the browser of this PC: Chrome first, and Edge if there is no Chrome', () => {
  const env = { ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\me' };
  equal(
    browserOf(env, 'win32', () => true),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  );
  equal(
    browserOf(env, 'win32', (file) => file.includes('Edge') && file.includes('x86')),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  );
  equal(
    browserOf({ PATH: '/bin:/usr/bin' }, 'linux', (file) => file === '/usr/bin/chromium'),
    '/usr/bin/chromium',
  );
  equal(
    browserOf({}, 'linux', () => true),
    undefined,
  );
});

describe('look', { concurrency: 3, timeout: 120_000 }, () => {
  test('it clicks and types like a person, and prints what the page says then', () =>
    looking(async (run, port) => {
      const { text, code, dir } = await run(
        `http://localhost:${port}`,
        'click Buy a tank',
        'click buy',
        'picture shop',
        'js n.textContent',
        'click #who',
        'type Ann',
        'click Greet',
        'key b',
      );
      match(text, /^1\. click Buy a tank: clicked button "Buy a tank" at \d+,\d+\n2\. click buy: clicked button "Buy a tank" /, text);
      match(text, /\n3\. picture shop: \.cardcrew\/pictures\/shop\.png\n4\. js n\.textContent: "10"\n/);
      match(text, /\nTitle: Shop\n[^]*Coins: b\n[^]*Hello Ann\n/);
      match(text, /\nNo errors in the browser\.\n/);
      equal(code, 0);
      for (const name of ['shop', 'end']) equal((await readFile(path.join(dir, `.cardcrew/pictures/${name}.png`))).subarray(1, 4).toString(), 'PNG');
    }));

  test('it says what a person would notice: cut off, half outside, covered', () =>
    looking(async (run, port) => {
      const { text, code } = await run(String(port), 'click Under it', 'wait 1');
      match(
        text,
        /^1\. click Under it: clicked button#under "Under it" at \d+,\d+, but div#lid lies on top of it and took the click\nThe steps behind it were left out\.\n/,
      );
      match(text, /\nThis looks wrong at this size of the window:\n/);
      match(text, /\n- div\.name "Machine gunner" is cut off: its text needs \d+ pixels and has 60\n/);
      match(text, /\n- button#sign "A sign" stands half outside of the window\n/);
      match(text, /\n- button#under "Under it" is covered by div#lid\n/);
      equal(code, 1);
      const wide = await run(String(port), 'size 1600x900');
      ok(!wide.text.includes('stands half outside'), wide.text);
    }));

  test('it names what can be clicked if a step does not fit, and shows the errors of the page', () =>
    looking(
      async (run, port) => {
        const { text, code } = await run(String(port), 'click Sell');
        match(text, /^1\. click Sell: Nothing visible fits\. These can be clicked: button "Go"\n/);
        match(text, /\nErrors in the browser:\n- wrong 5\n[^]*- TypeError: Cannot read properties of undefined/);
        match(text, /404[^\n]*gone\.js/);
        equal(code, 1);
      },
      {
        '/': `<button>Go</button><script>console.error('wrong', 5)</script><script src="/gone.js"></script><script>nothing = undefined; nothing.here</script>`,
      },
    ));

  test('a page that draws by itself says how fast, and a file can be opened too', () =>
    looking(async (run) => {
      const { dir } = await run('help');
      await writeFile(path.join(dir, 'game.html'), '<canvas></canvas>');
      const { text } = await run('game.html');
      match(text, /\nIt draws \d+ pictures a second\.\nThere is no text on the page\.\n/);
      ok(existsSync(path.join(dir, '.cardcrew/pictures/end.png')));
    }));

  test('in the folder of a card it names the pictures the way the chat finds them, from the project', () =>
    looking(async (run) => {
      const { dir } = await run('help');
      await mkdir(path.join(dir, '.cardcrew'));
      await writeFile(path.join(dir, '.cardcrew/where.json'), JSON.stringify({ root: path.dirname(dir) }));
      await writeFile(path.join(dir, 'a.html'), 'Hi');
      const { text } = await run('a.html', 'picture shop');
      ok(text.startsWith(`1. picture shop: ${path.basename(dir)}/.cardcrew/pictures/shop.png\n`), text);
    }));

  test('without an address, or with a word that is no step, it explains itself', () =>
    looking(async (run) => {
      match((await run()).text, /^Use the project in a real browser, without a window:\n/);
      const { text, code } = await run('3000', 'jump up');
      match(text, /^"jump up" is no step\n\nUse the project/);
      equal(code, 1);
    }));
});
