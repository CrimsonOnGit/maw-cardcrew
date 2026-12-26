// The owner clicks through a whole project: the real start command, the real page, and chats without a brain behind it.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { Page } from 'playwright-core';
import { up } from '../src/cli/up.ts';
import { Coordinator } from '../src/coordinator/coordinator.ts';
import { endBrowser, withPage } from './browser.ts';
import { FakeChat, type Ways } from './fake-chat.ts';
import { BUG, card, type Loose } from './plans.ts';

after(endBrowser);

const SAMPLE = path.join(import.meta.dirname, '..', 'samples', 'converter');

/** The code in the line that the page shows for a chat. */
async function codeOn(page: Page, button: string): Promise<string> {
  await page.getByRole('button', { name: button, exact: true }).first().click();
  const line = await page.locator('dialog').getByText('./.cardcrew/crew join').innerText();
  await page.keyboard.press('Escape');
  return /join ([\w-]+)`/.exec(line)![1]!;
}

/** The same small page in its three versions: with a fault, repaired, and with one thing more. */
const VERSIONS: Record<string, string> = { C1: '5 m', C2: '5000 m', C3: '5000 m or 5 kg' };
const built = (id: string, more: Loose = {}): object => ({
  features: [
    { id: 'page', title: 'Converter page', finish: id, try: { say: 'Convert 5 km.', open: 'page.html', steps: ['Click “Open it”. A page shows 5000 m.'] } },
  ],
  cards: [
    card(id, ['page.html', 'say.js'], {
      ...{ title: `Page ${id}`, feature: 'page', goal: 'Show the length.', check: 'node --test' },
      ...(id === 'C1' ? {} : { rely_on: [] }),
      proof: { run: 'node say.js', expect: VERSIONS[id] },
      ...more,
    }),
  ],
});
const filesOf = (id: string): Record<string, string> => ({ 'page.html': `<h1>${VERSIONS[id]}</h1>\n`, 'say.js': `console.log('${VERSIONS[id]}');\n` });

test('a whole project from a plain folder to a new request, by clicking only', { timeout: 180_000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'walk é ')),
    root = path.join(base, 'My converter'),
    sample = await readFile(path.join(SAMPLE, 'plan.json'), 'utf8'),
    opened = Promise.withResolvers<string>();
  await cp(path.join(SAMPLE, 'start'), root, { recursive: true });
  let running: { stop: () => Promise<void> } | undefined,
    said = '',
    over = false;
  /** What the programs of the PC were asked to do. */
  const did: string[][] = [];
  const begun = up({
    root,
    home: path.join(base, 'home'),
    args: [],
    github: async () => false,
    open: async (address) => opened.resolve(address),
    say: (text) => void (said += `${text}\n`),
    started: (one) => (running = one),
    programs: () => ({
      open: async (what) => void did.push(['open', path.basename(what)]),
      show: async (folder, file) => void did.push(['show', path.basename(file ?? folder)]),
      window: async (command) => void did.push(['window', command]),
    }),
  });
  try {
    await withPage(await Promise.race([opened.promise, begun.then(() => Promise.reject(new Error(said)))]), async (page) => {
      const step = (name: string): Promise<void> => page.locator('.steps li.now').getByRole('heading', { name }).waitFor();
      await page.getByRole('button', { name: 'Save first version' }).click();
      await step('Check the commands of your project');
      equal(await begun, 0);
      ok(running instanceof Coordinator);
      const { engine } = running;

      await page.getByLabel('Check', { exact: false }).first().fill('node --test');
      await page.getByRole('button', { name: 'Use these' }).click();
      await page.getByText('The check passes: node --test').waitFor({ timeout: 60_000 });
      await page.getByLabel('Your request').fill('A converter for lengths and weights');
      await page.getByRole('button', { name: 'Make a plan' }).click();
      await step('Bring in your planner');

      const plan = (job: string): string => {
        if (job.includes('5 km is not 5 m.')) return JSON.stringify(built('C2', { bug: BUG }));
        if (job.includes('Bigger letters first.')) return JSON.stringify({ ...built('C3'), later: [] });
        return job.includes('Please keep it small.') ? JSON.stringify({ ...built('C1'), later: ['Weights'] }) : sample;
      };
      const planner = await FakeChat.enter(root, await codeOn(page, 'Your planner'), { role: 'planner', plan });
      const sent = (): boolean => engine.db.has("select 1 from plans where state = 'waiting'"),
        read = page.locator('.call').getByRole('button', { name: 'Read the plan' });
      await planner.live(sent);
      await page.getByRole('button', { name: 'Read the plan' }).first().click();
      await page.getByRole('heading', { name: 'Most wanted files' }).waitFor();
      await page.getByLabel('What should be different?').fill('Please keep it small.');
      await page.getByRole('button', { name: 'Send back' }).click();
      await page.locator('dialog[open]').waitFor({ state: 'detached' });
      // The page shows the old plan for up to half a second more.
      await read.waitFor({ state: 'detached' });
      await planner.live(sent);
      match(planner.read.join('\n'), /Please keep it small\./);
      /** Reads the plan that waits, and says yes. */
      const approve = async (title: string): Promise<void> => {
        await read.click();
        await page.locator('dialog').getByRole('heading', { name: title }).waitFor();
        await page.getByRole('button', { name: 'Approve' }).click();
        await page.locator('dialog[open]').waitFor({ state: 'detached' });
      };
      await approve('Prototype');
      await step('Add chats that build');

      const ways: Ways = { files: filesOf },
        chats = [planner];
      for (let n = 0; n < 3; n++) chats.push(await FakeChat.enter(root, await codeOn(page, 'Add a chat'), ways));
      await page.locator('.steps').waitFor({ state: 'detached' });
      deepEqual(engine.db.list('select role from chats order by role'), ['crew', 'crew', 'crew', 'planner']);
      const living = Promise.all(chats.map((chat) => chat.live(() => over).catch((error: unknown) => over || Promise.reject(error)))),
        stuck = living.then(
          () => new Promise<never>(() => {}),
          (error: unknown) => Promise.reject(error),
        );
      stuck.catch(() => {});
      /** Whatever the page waits for, a chat that gets no further ends it. */
      const sees = (what: Promise<void>): Promise<void> => Promise.race([what, stuck]);

      // The prototype has a fault. The owner sees it, says so, and gets the repair.
      await sees(page.getByRole('heading', { name: 'The prototype is ready' }).waitFor({ timeout: 60_000 }));
      const sheet = page.locator('dialog');
      await page.locator('.call').getByRole('button', { name: 'Converter page' }).click();
      await sheet.getByRole('button', { name: 'Open it' }).click();
      await sheet.getByText('Opened on your PC').waitFor();
      await sheet.getByRole('button', { name: 'Show in folder' }).click();
      match(await readFile(path.join(root, 'page.html'), 'utf8'), /^<h1>5 m<\/h1>/, 'what is finished lies in the folder of the owner');
      await sheet.locator('summary', { hasText: 'Doesn’t work' }).click();
      await sheet.getByLabel('What did you do?').fill('I opened it.');
      await sheet.getByLabel('What did you expect?').fill('5000 m');
      await sheet.getByLabel('What happened?').fill('5 km is not 5 m.');
      await sheet.getByRole('button', { name: 'Send' }).click();
      await sheet.locator('.verdict').getByText('Being repaired').waitFor();
      equal(await sheet.getByRole('button', { name: 'Works', exact: true }).count(), 0);
      await page.keyboard.press('Escape');
      await sees(read.waitFor({ timeout: 60_000 }));
      await approve('Repair: Converter page');
      await sees(page.getByRole('heading', { name: 'The prototype is ready' }).waitFor({ timeout: 60_000 }));
      await page.locator('.call').getByRole('button', { name: 'Converter page' }).click();
      await sheet.getByText('5 km is not 5 m.').waitFor();
      await sheet.getByRole('button', { name: 'Open it' }).click();
      await sheet.getByRole('button', { name: 'Works', exact: true }).click();
      await sheet.getByRole('button', { name: 'Report a problem' }).waitFor();
      await page.keyboard.press('Escape');

      // The next stage, with a wish.
      await page.getByRole('heading', { name: 'Stage 1 is built' }).waitFor();
      await page.getByLabel('What should change first?').fill('Bigger letters first.');
      await page.getByRole('button', { name: 'Plan the next stage' }).click();
      await sees(read.waitFor({ timeout: 60_000 }));
      await approve('Stage 2: Weights');
      await sees(page.getByRole('heading', { name: 'Converter page is ready to try' }).waitFor({ timeout: 60_000 }));
      ok(!chats.some((chat) => /All cards are finished/.test(chat.last)), 'nobody goes while the owner still has to try something');
      await page.getByRole('button', { name: 'Try it', exact: true }).click();
      await sheet.getByRole('button', { name: 'Works', exact: true }).click();
      await sheet.getByRole('button', { name: 'Report a problem' }).waitFor();
      await page.keyboard.press('Escape');

      // All of them hear that everything is finished. A new request names the chat that has to be woken for it.
      await living;
      for (const chat of chats) match(chat.last, /All cards are finished\. You may stop here\./);
      await page.getByRole('button', { name: 'New request' }).click();
      await page.getByLabel('Your request').fill('The same for temperatures');
      await page.getByRole('button', { name: 'Make a plan' }).click();
      await page.getByRole('heading', { name: 'Wake a chat' }).waitFor();
      match(await page.locator('.call.open').innerText(), new RegExp(planner.short));
      deepEqual(did, [
        ['open', 'page.html'],
        ['show', 'page.html'],
        ['open', 'page.html'],
      ]);
    });
  } finally {
    over = true;
    await running?.stop();
    await begun;
    await rm(base, { recursive: true, force: true, maxRetries: 10 });
  }
});
