// The live page in a real browser: the headline, the bar with a piece for each card, the map, and the crew.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import type { Picture } from '../src/coordinator/picture.ts';
import { cutOff, endBrowser, withStage } from './browser.ts';
import { card, chat, feature, LONG, quietPicture } from './busy.ts';

after(endBrowser);

const later = ['C3', 'C4', 'C5', 'C6'];
const game = (more: Partial<Picture> = {}): Picture =>
  quietPicture({
    version: 'First version',
    modules: ['Groundwork', 'Battle', 'Look'],
    features: [feature('play', 'The game', { state: 'building', done: 1, all: 7 } as object)],
    cards: [
      card('OLD', 'Built long ago', 'play', { state: 'done', now: false, module: 'Groundwork' }),
      card('C1', 'Shell', 'play', { state: 'done', module: 'Groundwork', worker: 'cedar', says: 'The empty page.' }),
      card('C2', 'Battle core', 'play', {
        state: 'working',
        place: 'seat:maple',
        worker: 'maple',
        since: 360,
        module: 'Battle',
        after: ['C1'],
        says: 'Works out who is hit.',
      }),
      ...later.map((id) => card(id, `Part ${id}`, 'play', { module: id < 'C5' ? 'Battle' : 'Look', after: ['C1', 'C2'], waits: ['C2'] })),
      card('C7', 'Put it together', 'play', { module: 'Groundwork', after: ['C1', ...later], waits: later }),
    ],
    chats: [chat('maple', 'working', { job: 'C2', since: 360 }), chat('cedar', 'waiting', { since: 540 })],
    ...more,
  });
const bar = (page: Page) => page.getByRole('region', { name: 'Your project' });
const piece = (page: Page, id: string) => page.locator(`[data-piece="${id}"]`);

describe('the live page', { concurrency: 4 }, () => {
  test(
    'one sentence says what is going on, and its button does it',
    withStage(
      () => game({ paused: true }),
      async (stage, page) => {
        const now = page.locator('.now-line');
        match(await now.innerText(), /The crew is paused/);
        await now.getByRole('button', { name: 'Go on' }).click();
        await stage.sent([['pause', { on: false }]]);
        stage.show({ paused: false });
        await now.getByText('maple is building C2 Battle core. As soon as it is in, 4 more cards can start.').waitFor();
        stage.show({ features: [feature('play', 'The game')], cards: stage.picture.cards.map((one) => ({ ...one, state: 'done', waits: [] })) });
        await now.getByRole('button', { name: 'Try it now' }).click();
        await page.locator('dialog .feature-sheet, dialog .use').first().waitFor();
      },
    ),
  );

  test(
    'a piece for each card of this version, by the parts of the project',
    withStage(
      () => game(),
      async (_stage, page) => {
        match(await bar(page).innerText(), /First version: 1 of 7 cards finished/);
        const groups = await bar(page).locator('.module').allInnerTexts();
        deepEqual(
          groups.map((words) => words.replace(/\s+/g, ' ')),
          ['Groundwork 1 of 2 C1 C7', 'Battle 0 of 3 C2 C3 C4', 'Look 0 of 2 C5 C6'],
        );
        const names = await bar(page)
          .locator('.piece')
          .evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')));
        deepEqual(names.slice(0, 3), [
          'C1 Shell, finished',
          'C7 Put it together, after 4 other cards, Finishes this version',
          'C2 Battle core, maple builds it, Opens 4 cards',
        ]);
      },
    ),
  );

  test(
    'a click tells what a card needs and what it opens, and leads on to the next one',
    withStage(
      () => game(),
      async (stage, page) => {
        await piece(page, 'C2').click();
        const told = page.locator('.tellme');
        match(
          (await told.innerText()).replace(/\s+/g, ' '),
          /Battle core.*Works out who is hit\. Part Battle Now maple builds it For 6 minutes.*Needs first C1 Shell Opens C3 Part C3 C4 Part C4 C5 Part C5 C6 Part C6/,
        );
        equal(await bar(page).locator('.piece.far').count(), 1, 'the last card has nothing to do with it');
        await told.getByRole('button', { name: 'C5 Part C5' }).click();
        await told.getByRole('heading', { name: 'C5 Part C5' }).waitFor();
        await stage.redraw(page);
        await told.getByRole('button', { name: 'Show the whole card' }).click();
        await page.locator('dialog').getByRole('heading', { name: 'Part C5' }).waitFor();
        await page.keyboard.press('Escape');
        await told.getByRole('button', { name: 'Close' }).click();
        equal(await told.count(), 0);
      },
      { answer: (name) => ({ ok: name !== 'card' }) },
    ),
  );

  test(
    'the map: ways that are open and ways that are blocked, and the way of one card',
    withStage(
      () => game(),
      async (_stage, page) => {
        await page.getByRole('button', { name: 'Map', exact: true }).click();
        await page.locator('.node').first().waitFor();
        equal(await page.locator('.node').count(), 7);
        equal(await page.locator('.way.open').count(), 1);
        equal(await page.locator('.way.shut').count(), 8);
        const places = await page.locator('.node').evaluateAll((all) => all.map((one) => one.getBoundingClientRect().toJSON() as DOMRect));
        for (const [n, a] of places.entries())
          for (const b of places.slice(n + 1)) ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, 'two cards overlap');
        await piece(page, 'C3').click();
        deepEqual(await page.locator('.node.off').evaluateAll((all) => all.map((one) => one.getAttribute('data-piece'))), ['C4', 'C5', 'C6']);
        match(await page.locator('.tellme').innerText(), /Part C3/);
      },
    ),
  );

  test(
    'in a narrow window the map moves sideways and keeps its place',
    withStage(
      () => game(),
      async (stage, page) => {
        await page.getByRole('button', { name: 'Map', exact: true }).click();
        const place = page.locator('.scroll');
        await place.evaluate((one) => (one.scrollLeft = 120));
        stage.show({ cards: stage.picture.cards.map((one) => (one.id === 'C2' ? { ...one, checking: true } : one)) });
        await page.locator('.node').getByText('being checked').waitFor();
        equal(await place.evaluate((one) => one.scrollLeft), 120);
      },
      {},
      { width: 500, height: 900 },
    ),
  );

  test(
    'what is ready to try stands below the bar, and what is being built does not',
    withStage(
      () => game(),
      async (stage, page) => {
        await bar(page).waitFor();
        equal(await page.locator('.to-try').count(), 0);
        stage.show({ features: [feature('play', 'The game'), feature('more', 'More', { state: 'building' } as object)] });
        match(await page.locator('.to-try').innerText(), /The game\s+Ready to try/);
        ok(!(await page.locator('.to-try').innerText()).includes('More'));
        await page.locator('.to-try').getByRole('button', { name: 'The game' }).click();
        await page.locator('dialog .use').waitFor();
      },
    ),
  );

  test(
    'each chat says what it does and for how long, and who made a card that is reviewed',
    withStage(
      () => game(),
      async (stage, page) => {
        const row = (name: string) => page.locator('.seat', { hasText: name });
        match(await row('maple').innerText(), /building\s+for 6 minutes/);
        match(await row('cedar').innerText(), /waiting\s+for 9 minutes/);
        stage.show({
          cards: stage.picture.cards.map((one) => (one.id === 'C2' ? { ...one, state: 'review', place: 'review', reviewer: 'cedar' } : one)),
          chats: [chat('maple', 'out'), chat('cedar', 'reviewing', { job: 'C2' })],
        });
        await row('maple').getByText('made by maple').waitFor();
        match(await row('maple').innerText(), /out of hours/);
        equal(await page.getByText('Being added').count(), 1);
        equal(await page.getByText('asleep').count(), 0);
      },
    ),
  );

  test(
    'cards that a big one has just opened light up, and no sign turns for ever',
    withStage(
      () => game(),
      async (stage, page) => {
        await bar(page).waitFor();
        stage.show({
          cards: stage.picture.cards.map((one) => ({ ...one, waits: one.id === 'C7' ? one.waits : [], state: one.id === 'C2' ? 'done' : one.state })),
          feed: [{ seq: 9, at: Date.now() / 1000, type: 'card.done', card: 'C2', chat: '', text: 'C2 has landed.' }],
        });
        await page.getByText('C2 Battle core is in!').waitFor();
        equal(await bar(page).locator('.piece.lit').count(), 4);
        equal(await page.locator('.feed [data-m="done"]').count(), 1);
        equal(await page.locator('.turn').count(), 0);
      },
    ),
  );

  for (const width of [380, 760, 1400])
    test(
      `nothing is cut off at a width of ${width}`,
      withStage(
        () => {
          const picture = game();
          return {
            ...picture,
            modules: ['Groundwork', 'Battle', 'Look'],
            cards: picture.cards.map((one) => (one.id === 'C3' ? { ...one, title: LONG, says: LONG } : one)),
          };
        },
        async (_stage, page) => {
          await piece(page, 'C3').click();
          await page.locator('.tellme').waitFor();
          deepEqual(await cutOff(page), []);
          await page.getByRole('button', { name: 'Map', exact: true }).click();
          await page.locator('.node').first().waitFor();
          deepEqual(
            (await cutOff(page)).filter((one) => !one.startsWith('DIV.scroll')),
            [],
          );
        },
        {},
        { width, height: 900 },
      ),
    );
});
