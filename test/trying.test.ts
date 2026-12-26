// Trying what was built, in a real browser: the steps, the buttons that open and run it, and the owner's answer.
import { deepEqual, equal, match } from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import type { Need, Picture, ShownFeature } from '../src/coordinator/picture.ts';
import { cutOff, endBrowser, withStage } from './browser.ts';
import { card, chat, feature, LONG, quietPicture } from './busy.ts';

after(endBrowser);

const need: Need = { id: 'try:app:1', kind: 'try', feature: 'app' };
const app = (more: Partial<ShownFeature> = {}): ShownFeature => {
  const one = feature('app', 'Convert lengths', more);
  return { ...one, try: { ...one.try, open: 'http://127.0.0.1:3000/', run: 'node server.js', ...more.try } };
};
const NOW = { state: 'running', text: '', output: '', copy: false, old: false, packages: false } as const;
const picture = (more: Partial<ShownFeature> = {}, rest: Partial<Picture> = {}): Picture =>
  quietPicture({ features: [app(more)], needs: [need], chats: [chat('birch', 'waiting')], ...rest });
const button = (page: Page, name: string) => page.locator('dialog').getByRole('button', { name, exact: true });
const shown = async (page: Page): Promise<string[]> =>
  (await page.locator('dialog .use button:visible').allInnerTexts()).map((name) => name.trim()).filter((name) => name !== 'Copy');
const openIt = (page: Page): Promise<void> => page.getByRole('button', { name: 'Try it' }).click();

describe('trying a feature on the page', { concurrency: 4 }, () => {
  test(
    'what a chat has seen, the steps and what is opened stand together',
    withStage(
      () => picture({ tried: { by: 'birch', text: 'Steps 1 and 2 are right.' }, notYet: ['the volumes, stage 2 uses them'], said: 'It showed 5 m.' }),
      async (stage, page) => {
        match(await page.locator('.call.open').innerText(), /Look at Convert lengths\./);
        await openIt(page);
        const text = await page.locator('dialog').innerText();
        for (const part of [
          /birch has tried it/,
          /Steps 1 and 2 are right\./,
          /You had reported/,
          /It showed 5 m\./,
          /Look at Convert lengths\./,
          /Not used yet/,
          /the volumes, stage 2/,
        ])
          match(text, part);
        deepEqual(await page.locator('dialog ol.todo > li').allInnerTexts(), ['Type 5 km.', 'It shows 5000 m.']);
        match(await page.locator('dialog .use').innerText(), /node server\.js[\s\S]*127\.0\.0\.1:3000/);
        deepEqual(await shown(page), ['Open it', 'Show in folder']);
        await button(page, 'Open it').click();
        await button(page, 'Show in folder').click();
        await stage.sent([
          ['try/open', { feature: 'app' }],
          ['try/folder', { feature: 'app' }],
        ]);
      },
    ),
  );

  test(
    'each way of trying has its button',
    withStage(picture, async (stage, page) => {
      await openIt(page);
      const has = async (tried: Partial<ShownFeature['try']>, names: string[]): Promise<void> => {
        stage.show({ features: [app({ try: { ...app().try, ...tried } })] });
        await page.waitForFunction((count) => document.querySelectorAll('dialog .use button:not([aria-label])').length === count, names.length);
        deepEqual(await shown(page), names);
      };
      await has({ open: 'index.html', run: '' }, ['Open it', 'Show in folder']);
      await has({ open: '', run: 'node cli.js 5 km m' }, ['Run it', 'In a terminal window', 'Show in folder']);
      await button(page, 'In a terminal window').click();
      await button(page, 'Run it').click();
      await stage.sent([
        ['try/run', { feature: 'app', window: true }],
        ['try/run', { feature: 'app' }],
      ]);
      await has({ open: '', run: '' }, ['Show in folder']);
    }),
  );

  test(
    'the page follows what runs: starting, silent, running, a newer version, ended',
    withStage(picture, async (stage, page) => {
      await openIt(page);
      const box = page.locator('dialog .now'),
        says = async (now: Partial<NonNullable<ShownFeature['now']>>, words: string): Promise<void> => {
          stage.show({ features: [app({ now: { ...NOW, ...now } })] });
          await box.getByText(words).waitFor();
        };
      await says({ state: 'preparing' }, 'Getting it ready');
      await says({ state: 'starting', output: 'one moment' }, 'Starting');
      equal(await box.locator('pre').innerText(), 'one moment');
      await says({ state: 'silent', text: 'Nothing answers at 127.0.0.1:3000 yet.' }, 'Nothing answers at 127.0.0.1:3000 yet.');
      await says({ state: 'running', copy: true }, 'a copy of the newest version');
      await button(page, 'Stop').click();
      await stage.sent([['try/stop', { feature: 'app' }]]);
      await says({ state: 'running', old: true }, 'A newer version is there. Stop it and open it again.');
      await says({ state: 'ended' }, 'It has ended.');
      equal(await button(page, 'Stop').count(), 0);
      stage.show({ packages: { state: 'missing', output: '' } });
      await says({ state: 'failed', packages: true, text: 'It needs new packages.' }, 'It needs new packages.');
      await button(page, 'Install the new packages').click();
      await stage.sent([['folder/setup', {}]]);
      stage.show({ packages: { state: 'installing', output: '' } });
      await box.getByText('The packages are being installed').waitFor();
      stage.show({ packages: { state: 'fine', output: '' } });
      await box.getByText('They are installed now').waitFor();
    }),
  );

  test(
    'works: a green tick, and a problem can still be reported',
    withStage(picture, async (stage, page) => {
      await openIt(page);
      await button(page, 'Works').click();
      await stage.sent([['feature', { feature: 'app', round: 1, works: true }]]);
      stage.show({ features: [app({ state: 'works' })], needs: [] });
      await page.locator('dialog .verdict .state', { hasText: 'Works' }).waitFor();
      equal(await page.locator('dialog').getByText('Doesn’t work').count(), 0);
      deepEqual(await shown(page), ['Open it', 'Show in folder'], 'it can still be opened');
      await page.locator('dialog .verdict').getByRole('button', { name: 'Report a problem' }).click();
      await page.getByLabel('What is wrong with “Convert lengths”?').fill('It hangs.');
      await page.locator('dialog').getByRole('button', { name: 'Send' }).click();
      await stage.sent([['report', { text: 'It hangs.', feature: 'app', pictures: [] }]]);
    }),
  );

  test(
    'does not work: three questions, then it is being repaired',
    withStage(picture, async (stage, page) => {
      await openIt(page);
      await page.locator('dialog summary', { hasText: 'Doesn’t work' }).click();
      await page.getByLabel('What did you do?').fill('I typed 5.');
      // A new picture must not take away what is being written.
      await stage.redraw(page);
      await page.getByLabel('What did you expect?').fill('5000 m');
      await page.getByLabel('What happened?').fill('5 m');
      await button(page, 'Send').click();
      await stage.sent([['feature', { feature: 'app', round: 1, works: false, did: 'I typed 5.', expected: '5000 m', happened: '5 m' }]]);
      stage.show({ features: [app({ state: 'broken', said: 'What I did: I typed 5.' })], needs: [] });
      await page.locator('dialog .verdict').getByText('Being repaired').waitFor();
      equal(await button(page, 'Works').count(), 0);
      deepEqual(await shown(page), ['Open it', 'Show in folder']);
    }),
  );

  test(
    'every feature opens from the list of all cards, also one that is not built yet',
    withStage(
      () =>
        quietPicture({
          features: [app({ state: 'works' }), feature('later', 'Volumes', { state: 'building', round: 0, done: 1, all: 4 })],
          cards: [card('C1', 'Litres', 'later')],
        }),
      async (_, page) => {
        await page.locator('.project').getByRole('button', { name: 'Convert lengths' }).click();
        await button(page, 'Open it').waitFor();
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'All cards' }).click();
        await page.getByRole('heading', { name: 'Volumes' }).getByRole('button').click();
        match(await page.locator('dialog').innerText(), /1 of 4 cards/);
        deepEqual(await shown(page), []);
      },
    ),
  );

  test(
    'a program that may block the folder can be stopped there, and new packages are offered',
    withStage(
      () =>
        picture(
          { now: { ...NOW } },
          {
            needs: [
              { id: 'folder', kind: 'folder', by: 1, why: 'held', files: ['a.js'], text: '' },
              { id: 'packages', kind: 'packages', state: 'missing', output: '' },
            ],
          },
        ),
      async (stage, page) => {
        const call = page.locator('.call.open');
        match(await call.innerText(), /Convert lengths still runs/);
        await call.getByRole('button', { name: 'Stop' }).click();
        await call.getByRole('button', { name: 'Try again' }).click();
        await page.getByRole('button', { name: 'New packages for your folder' }).click();
        await call.getByRole('button', { name: 'Install the new packages' }).click();
        await stage.sent([
          ['try/stop', { feature: 'app' }],
          ['folder', {}],
          ['folder/setup', {}],
        ]);
        stage.show({ needs: [{ id: 'packages', kind: 'packages', state: 'failed', output: 'no network' }] });
        await call.getByText('no network').waitFor();
      },
    ),
  );

  for (const width of [380, 1400])
    test(
      `nothing is cut off at ${width}`,
      withStage(
        () =>
          picture({
            title: LONG,
            said: LONG,
            notYet: [LONG],
            now: { ...NOW, output: LONG, copy: true, old: true },
            try: { say: LONG, steps: [LONG], open: LONG, run: `node ${LONG}`, place: `C:/converter/${LONG}` },
          }),
        async (_, page) => {
          await page.evaluate(() => {
            document.documentElement.style.setProperty('--text', 'Verdana, "DejaVu Sans"');
            document.documentElement.style.setProperty('--head', 'Verdana, "DejaVu Sans"');
          });
          await openIt(page);
          await button(page, 'Open it').waitFor();
          deepEqual(await cutOff(page), []);
        },
        {},
        { width, height: 900 },
      ),
    );
});
