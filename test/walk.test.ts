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
import { FakeChat } from './fake-chat.ts';

after(endBrowser);

const SAMPLE = path.join(import.meta.dirname, '..', 'samples', 'converter');

/** The code in the line that the page shows for a chat. */
async function codeOn(page: Page, button: string): Promise<string> {
  await page.getByRole('button', { name: button, exact: true }).first().click();
  const line = await page.locator('dialog').getByText('./.cardcrew/crew join').innerText();
  await page.keyboard.press('Escape');
  return /join ([\w-]+)`/.exec(line)![1]!;
}

test('from a plain folder to a crew at work, by clicking only', { timeout: 180_000 }, async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'walk é ')),
    root = path.join(base, 'My converter'),
    plan = await readFile(path.join(SAMPLE, 'plan.json'), 'utf8'),
    opened = Promise.withResolvers<string>();
  await cp(path.join(SAMPLE, 'start'), root, { recursive: true });
  let running: { stop: () => Promise<void> } | undefined,
    said = '';
  const over = up({
    root,
    home: path.join(base, 'home'),
    args: [],
    github: async () => false,
    open: async (address) => opened.resolve(address),
    say: (text) => void (said += `${text}\n`),
    started: (one) => (running = one),
  });
  try {
    await withPage(await Promise.race([opened.promise, over.then(() => Promise.reject(new Error(said)))]), async (page) => {
      const step = (name: string): Promise<void> => page.locator('.steps li.now').getByRole('heading', { name }).waitFor();
      await page.getByRole('button', { name: 'Save first version' }).click();
      await step('Check the commands of your project');
      equal(await over, 0);
      ok(running instanceof Coordinator);
      const { engine } = running;

      await page.getByLabel('Check', { exact: false }).first().fill('node --test');
      await page.getByRole('button', { name: 'Use these' }).click();
      await page.getByText('The check passes: node --test').waitFor({ timeout: 60_000 });
      await page.getByLabel('Your request').fill('A converter for lengths and weights');
      await page.getByRole('button', { name: 'Make a plan' }).click();
      await step('Bring in your planner');

      const planner = await FakeChat.enter(root, await codeOn(page, 'Your planner'), { role: 'planner', plan: () => plan });
      const sent = (): boolean => engine.db.has("select 1 from plans where state = 'waiting'");
      await planner.live(sent);
      await page.getByRole('button', { name: 'Read the plan' }).first().click();
      await page.getByRole('heading', { name: 'Most wanted files' }).waitFor();
      await page.getByLabel('What should be different?').fill('Please keep it small.');
      await page.getByRole('button', { name: 'Send back' }).click();
      await page.locator('dialog[open]').waitFor({ state: 'detached' });
      // The page shows the old plan for up to half a second more.
      await page.getByRole('button', { name: 'Read the plan' }).first().waitFor({ state: 'detached' });
      await planner.live(sent);
      match(planner.read.join('\n'), /Please keep it small\./);

      await page.getByRole('button', { name: 'Read the plan' }).first().click();
      await page.getByRole('button', { name: 'Approve' }).click();
      await step('Add chats that build');
      const maple = await FakeChat.enter(root, await codeOn(page, 'Add a chat'));
      match(await maple.say('next'), /^JOB for \S+: card /m);
      await page.locator('.steps').waitFor({ state: 'detached' });
      await page.locator('.seat', { hasText: maple.short }).locator('.card').waitFor();
      deepEqual(engine.db.list('select role from chats order by role'), ['crew', 'planner']);
    });
  } finally {
    await running?.stop();
    await over;
    await rm(base, { recursive: true, force: true, maxRetries: 10 });
  }
});
