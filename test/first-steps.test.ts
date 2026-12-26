// The way to the first result, in a real browser: project, commands, request, planner, plan and crew.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import type { Need, ShownRequest } from '../src/coordinator/picture.ts';
import type { PlanPage } from '../src/coordinator/plan-page.ts';
import type { SetUp } from '../src/coordinator/setup.ts';
import { cutOff, endBrowser, withStage } from './browser.ts';
import { busyPicture, card, chat, quietPicture, wish } from './busy.ts';

after(endBrowser);

const SETUP = quietPicture().setup,
  LONG = 'src/a_very_long_name_without_any_space_that_somebody_has_given_to_a_file_of_this_project.js';
const asked = (more: Partial<ShownRequest> = {}): ShownRequest => ({ id: 1, kind: 'goal', text: 'A converter', state: 'waiting', by: '', ...more });
const LINE = {
  ok: true,
  text: 'Join my crew: run `./.cardcrew/crew join K7Q2-9FXM` in the terminal.',
  folder: 'C:\\converter',
  setting: { do: 'Put this into your settings:', text: '{"allow": true}' },
  most: 0,
};
const PLAN: PlanPage = {
  plan: 1,
  about: { title: 'Prototype', text: 'A converter', by: '' },
  features: [{ title: 'Command line', say: 'Convert 5 km.', steps: ['Type 5.', 'Look.'], again: false }],
  later: ['Weights'],
  gone: ['Colours'],
  wanted: [
    { file: 'src/app.js', cards: ['C1', 'C2', 'C3', 'C4'], lines: 812, answer: 'C1 splits it first' },
    { file: LONG, cards: ['C1'], lines: null, answer: '' },
  ],
  cards: ['C1', 'C2'].map((id) => ({
    id,
    title: `Card ${id}`,
    feature: 'Command line',
    module: id === 'C1' ? 'Entry' : 'Converters',
    goal: 'It converts.',
    why: id === 'C1' ? 'It is one table.' : '',
    replaces: '',
    change: ['src/app.js', LONG],
    rely: ['src/words.js'],
    after: id === 'C2' ? ['C1'] : [],
    lines: ['5 km is 5000 m.'],
    check: 'node --test',
  })),
  together: 2,
  commands: ['node --test', 'node cli.js'],
  proposes: [{ name: 'check', old: 'node old.js', new: 'node --test' }],
  warnings: ['C1 is large.'],
  approvals: ['package.json (C1)'],
  changes: ['Type numbers'],
  ideas: [{ text: 'Dark mode', answer: 'no', cards: [], why: 'Not now.' }],
  owner: ['Get a key.'],
  drop: [{ id: 'C9', title: 'Old one' }],
};
const planNeed = { id: 'plan:1', kind: 'plan', plan: 1, about: '', changes: [] } satisfies Need;
const now = (page: Page) => page.locator('.steps li.now');
const step = (page: Page, name: string): Promise<void> => now(page).getByRole('heading', { name }).waitFor();

describe('the way to the first result', { concurrency: 4 }, () => {
  test(
    'a folder without a saved version: what goes in, what stays out and why',
    withStage(
      () => quietPicture({ first: { files: ['a.js', 'b.js'], count: 300, bytes: 2_400_000, left: [{ path: '.env', why: 'It may hold passwords.' }] } }),
      async (stage, page) => {
        await page.getByRole('heading', { name: 'It holds 300 files (2 MB)' }).waitFor();
        await page.getByText('and 298 more').waitFor();
        await page.getByText('It may hold passwords.').waitFor();
        equal(await page.getByRole('region', { name: 'Tell the crew' }).count(), 0, 'there is no crew yet');
        await page.getByRole('button', { name: 'Look again' }).click();
        await page.getByRole('button', { name: 'Save first version' }).click();
        await page.getByText('Your first version is saved.').waitFor();
        await stage.sent([
          ['first-version/look', {}],
          ['first-version', {}],
        ]);
        stage.show({ first: null });
        await step(page, 'Say what you want built');
      },
    ),
  );

  test(
    'one step after the other, and only the next one is open',
    withStage(
      () => quietPicture({ setup: { ...SETUP, state: 'ask' } }),
      async (stage, page) => {
        await step(page, 'Check the commands of your project');
        equal(await page.locator('.steps .body').count(), 1);
        stage.show({ setup: { ...SETUP, commands: { setup: '', check: 'node --test', start: '' } } });
        await step(page, 'Say what you want built');
        await now(page).getByLabel('Your request').fill('A converter');
        ok(await now(page).getByLabel('Show me a prototype first').isChecked());
        await now(page).getByRole('button', { name: 'Make a plan' }).click();
        await page.waitForFunction(() => document.querySelector('textarea')?.value === '');
        await stage.sent([['request', { text: 'A converter', prototype: true }]]);
        stage.show({ requests: [asked()], wishes: [wish(1, 'build', 'A converter', 'waiting')] });
        await step(page, 'Bring in your planner');
        await page.locator('.told-list').getByText('Waits for a planner').waitFor();
        stage.show({ chats: [chat('aspen', 'planning', { role: 'planner' })], requests: [asked({ state: 'writing', by: 'aspen' })] });
        await step(page, 'Approve the plan');
        await now(page).getByText('aspen is writing the plan').waitFor();
        stage.show({ needs: [planNeed], requests: [asked({ state: 'answer', by: 'aspen' })] });
        await now(page).getByRole('button', { name: 'Read the plan' }).waitFor();
        stage.show({ needs: [], requests: [], cards: [card('C1', 'One', '')] });
        await step(page, 'Add chats that build');
        stage.show({ chats: [...stage.picture.chats, chat('maple', 'working')] });
        await page.locator('.steps').waitFor({ state: 'detached' });
        await page.getByRole('region', { name: 'Tell the crew' }).getByLabel('Your message').waitFor();
      },
    ),
  );

  test(
    'the planner may come before the request',
    withStage(
      () => quietPicture({ chats: [chat('aspen', 'waiting', { role: 'planner' })] }),
      async (stage, page) => {
        await step(page, 'Say what you want built');
        stage.show({ requests: [asked()] });
        await step(page, 'Approve the plan');
      },
    ),
  );

  test(
    'the commands: as they were found, or as the owner wants them',
    withStage(
      () => quietPicture({ setup: { ...SETUP, state: 'ask', commands: { setup: 'npm ci', check: 'npm test', start: '' }, protected: ['a.key'] } }),
      async (stage, page) => {
        const form = now(page);
        equal(await form.getByLabel('Install packages').inputValue(), 'npm ci');
        await form.getByLabel('Check').fill('node --test');
        await form.getByText('Files with rules of their own').click();
        await form.getByLabel('Files that may be long').fill('data/\n\n words.txt ');
        await stage.redraw(page);
        equal(await form.getByLabel('Check').inputValue(), 'node --test', 'a new picture leaves it alone');
        ok(await form.getByLabel('Files that may be long').isVisible(), 'and what was unfolded');
        await form.getByRole('button', { name: 'Use these' }).click();
        await form.getByRole('button', { name: 'This project has no check yet' }).click();
        const names = { protected: ['a.key'], exempt: ['data/', 'words.txt'] };
        await stage.sent([
          ['commands', { setup: 'npm ci', check: 'node --test', start: '', ...names }],
          ['commands', { setup: 'npm ci', check: '', start: '', ...names }],
        ]);
        stage.show({ setup: { ...stage.picture.setup, state: 'testing' } });
        await page.getByText('Your project is being tested in a new folder.').waitFor();
        const found: NonNullable<SetUp['found']> = { state: 'red', inTurn: false, output: '', missing: [], unsaved: [] };
        stage.show({ setup: { ...stage.picture.setup, state: 'missing', found: { ...found, missing: ['private.txt'] } } });
        await page.getByText('Every chat and its AI provider can read what you copy.').waitFor();
        await page.getByRole('button', { name: 'Leave them out' }).click();
        await page.getByRole('button', { name: 'Copy them into every folder' }).click();
        await stage.sent([
          ['commands/copy', { files: [] }],
          ['commands/copy', { files: ['private.txt'] }],
        ]);
        stage.show({ setup: { ...stage.picture.setup, state: 'ready', found: { ...found, missing: [], output: 'it is red' } } });
        await page.getByText('The check fails. Your planner repairs that first.').waitFor();
        await page.getByRole('button', { name: 'Commands', exact: true }).click();
        await page.locator('dialog').getByText('it is red').waitFor();
        await page.locator('dialog').getByRole('button', { name: 'Use these' }).waitFor();
      },
    ),
  );

  test(
    'what was asked for can be changed or dropped',
    withStage(
      () =>
        quietPicture({
          requests: [asked({ text: 'A <b>converter</b>' }), asked({ id: 2, kind: 'report', text: 'Slow', state: 'writing', by: 'aspen' })],
          wishes: [wish(1, 'build', 'A <b>converter</b>', 'waiting'), wish(2, 'broken', 'Slow', 'writing', { by: 'aspen' })],
        }),
      async (stage, page) => {
        const list = page.locator('.told-list li');
        await list.nth(1).getByText('aspen plans the repair').waitFor();
        await list.first().getByRole('button', { name: 'Change' }).click();
        const box = page.locator('dialog').getByLabel('Your request');
        equal(await box.inputValue(), 'A <b>converter</b>');
        await box.fill('A clock');
        await page.getByRole('button', { name: 'Save' }).click();
        await page.locator('dialog[open]').waitFor({ state: 'detached' });
        await list.first().getByRole('button', { name: 'Drop it' }).click();
        await stage.sent([
          ['request/change', { id: 1, text: 'A clock' }],
          ['request/drop', { id: 1 }],
        ]);
      },
    ),
  );

  test(
    '"Add a chat" says what to do in this app, and who has joined',
    withStage(
      () => quietPicture({ chats: [chat('aspen', 'waiting', { role: 'planner' })], limit: { text: '', useful: 4, here: 1 } }),
      async (stage, page) => {
        const sheet = page.locator('dialog');
        await page.getByRole('button', { name: 'Add a chat' }).click();
        await sheet.getByText('join K7Q2-9FXM').waitFor();
        await sheet.getByText('C:\\converter').waitFor();
        await sheet.getByText('{"allow": true}').waitFor();
        await sheet.getByText('This lets the chat run any code it writes, because the command runs its tests. Never allow everything.').waitFor();
        await sheet.getByText('4 chats can build and review at the moment, and 1 is here.').waitFor();
        equal(await sheet.getByLabel('Which account?').count(), 0);
        await sheet.getByLabel('Which app does the chat run in?').selectOption('Freebuff');
        await sheet.getByLabel('Which account?').selectOption('paid');
        await sheet.getByText('Freebuff allows 9 chats at the same time on this account, your planner included.').waitFor();
        equal(await sheet.getByText('Never allow everything').count(), 0, 'it needs no setting');
        stage.show({ chats: [...stage.picture.chats, chat('maple', 'waiting')] });
        await sheet.getByText('maple has joined.').waitFor();
        deepEqual(stage.pressed.filter(([name]) => name === 'code').at(-1), ['code', { role: 'crew', app: 'Freebuff', plan: 'paid' }]);
        deepEqual(stage.pressed.filter(([name]) => name === 'chats').at(-1), ['chats', { app: 'Freebuff', plan: 'paid' }]);
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'Your planner' }).click();
        await sheet.getByText('Take your strongest chat for this.').waitFor();
        await until(() => (stage.pressed.at(-1)![1] as { role?: string }).role === 'planner');
      },
      {
        answer: (name, body) => {
          const { app, plan } = body as { app?: string; plan?: string };
          return name === 'code' ? { ...LINE, ...(app === 'Freebuff' ? { setting: { do: '', text: '' }, most: plan === 'paid' ? 9 : 2 } : {}) } : { ok: true };
        },
      },
    ),
  );

  test(
    'the plan: the most wanted files stand above "Approve", and an answer needs words',
    withStage(
      () => busyPicture({ needs: [planNeed] }),
      async (stage, page) => {
        const sheet = page.locator('dialog');
        await page.locator('.call').getByRole('button', { name: 'Read the plan' }).click();
        await sheet.getByRole('heading', { name: 'Prototype' }).waitFor();
        match((await sheet.locator('tbody tr').first().innerText()).replace(/\s+/g, ' '), /^src\/app\.js 4 cards 812 C1 splits it first$/);
        match((await sheet.locator('tbody tr').nth(1).innerText()).replace(/\s+/g, ' '), / 1 card new fine$/);
        const order = await sheet.evaluate((all) => {
          const table = all.querySelector('table')!,
            yes = [...all.querySelectorAll('button')].find(({ textContent }) => textContent === 'Approve')!;
          return table.compareDocumentPosition(yes) & Node.DOCUMENT_POSITION_FOLLOWING;
        });
        ok(order);
        const said = await sheet.innerText();
        for (const words of [
          '2 cards, and 2 of them can be worked on at the same time',
          ...['Convert 5 km.', 'Weights', 'Colours', 'node old.js', 'C1 is large.', 'package.json (C1)', 'Type numbers', 'Dark mode: not planned. Not now.'],
          ...['Get a key.', 'C9 Old one', 'node cli.js'],
        ])
          ok(said.includes(words), words);
        equal((await sheet.locator('.cards').first().innerText()).trim().split('\n')[0], 'Entry');
        const colours = await sheet.locator('.cards').evaluateAll((all) => all.map((one) => one.getAttribute('data-f')));
        equal(new Set(colours).size, 2, 'each part of the project in its own colour');
        await sheet.getByText('Card C1').click();
        await sheet.getByText('It is one table.').waitFor();
        await sheet.getByRole('button', { name: 'Send back' }).click();
        equal(stage.pressed.length, 1, 'not without words');
        await sheet.getByLabel('What should be different?').fill('Smaller, please.');
        await sheet.getByRole('button', { name: 'Send back' }).click();
        await page.locator('dialog[open]').waitFor({ state: 'detached' });
        await page.locator('.call').getByRole('button', { name: 'Read the plan' }).click();
        await sheet.getByRole('button', { name: 'Approve' }).click();
        await page.locator('dialog[open]').waitFor({ state: 'detached' });
        await stage.sent([
          ['plan', { plan: 1 }],
          ['plan/answer', { plan: 1, text: 'Smaller, please.' }],
          ['plan', { plan: 1 }],
          ['plan/approve', { plan: 1 }],
        ]);
      },
      { answer: (name) => (name === 'plan' ? { ok: true, ...PLAN } : { ok: true }) },
    ),
  );

  test(
    'a repair says which chat has found the fault',
    withStage(
      () => busyPicture({ needs: [planNeed] }),
      async (_stage, page) => {
        await page.locator('.call').getByRole('button', { name: 'Read the plan' }).click();
        await page.locator('dialog').getByRole('heading', { name: 'Repair: Lengths' }).waitFor();
        match(await page.locator('dialog').innerText(), /birch has tried it and found this:\s+Step 2 shows 0\./);
      },
      { answer: { ok: true, ...PLAN, about: { title: 'Repair: Lengths', text: 'Step 2 shows 0.', by: 'birch' } } },
    ),
  );

  test(
    'a plan that was answered elsewhere does not open',
    withStage(
      () => busyPicture({ needs: [planNeed] }),
      async (_stage, page) => {
        await page.locator('.call').getByRole('button', { name: 'Read the plan' }).click();
        await page.getByText('Something has changed.').waitFor();
        await page.locator('dialog[open]').waitFor({ state: 'detached' });
      },
      { answer: { ok: false, text: 'Something has changed.' } },
    ),
  );

  test(
    'new commands of a plan need a yes of their own',
    withStage(
      () => busyPicture({ needs: [{ id: 'commands:1', kind: 'commands', plan: 1, wants: [{ name: 'check', old: 'node old.js', new: 'node --test' }] }] }),
      async (stage, page) => {
        const call = page.locator('.call');
        match((await call.innerText()).replace(/\s+/g, ' '), /Check: node --test instead of node old\.js/);
        await call.getByRole('button', { name: 'Allow' }).click();
        await call.getByRole('button', { name: 'Send back' }).click();
        await stage.sent([
          ['accept', { plan: 1 }],
          ['refuse', { plan: 1 }],
        ]);
      },
    ),
  );

  for (const width of [380, 1400])
    test(
      `nothing of it is cut off at a width of ${width}`,
      withStage(
        () => quietPicture({ first: { files: [LONG], count: 1, bytes: 5, left: [{ path: LONG, why: 'It is large.' }] } }),
        async (stage, page) => {
          await page.getByRole('button', { name: 'Save first version' }).waitFor();
          // Other systems have wider letters.
          await page.evaluate(() => ['--text', '--head'].forEach((name) => document.documentElement.style.setProperty(name, 'Verdana, "DejaVu Sans"')));
          deepEqual(await cutOff(page), []);
          stage.show({ first: null, setup: { ...SETUP, state: 'ask' }, requests: [asked({ text: LONG })], needs: [planNeed] });
          await step(page, 'Check the commands of your project');
          deepEqual(await cutOff(page), []);
          for (const [button, text] of [
            ['Add a chat', 'join K7Q2-9FXM'],
            ['Commands', 'Install packages'],
            ['Read the plan', 'Most wanted files'],
          ] as const) {
            await page.getByRole('button', { name: button, exact: true }).first().click();
            await page.locator('dialog').getByText(text).first().waitFor();
            for (const fold of await page.locator('dialog summary').all()) await fold.click();
            deepEqual(await cutOff(page), [], button);
            await page.keyboard.press('Escape');
          }
        },
        { answer: (name) => (name === 'plan' ? { ok: true, ...PLAN } : LINE) },
        { width, height: 900 },
      ),
    );
});

/** For what the page has sent. */
async function until(is: () => boolean): Promise<void> {
  for (const end = Date.now() + 15_000; !is(); await new Promise((go) => setTimeout(go, 10))) if (Date.now() > end) throw new Error('It never came.');
}
