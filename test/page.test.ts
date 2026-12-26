// The owner's page in a real browser.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import type { Picture } from '../src/coordinator/picture.ts';
import { endBrowser, Stage, withPage } from './browser.ts';
import { busyPicture, card, chat, NEEDS, quietPicture } from './busy.ts';
import { withSite, type Site } from './site.ts';

after(endBrowser);

type Size = Parameters<typeof withPage>[2];
const withStage =
  (picture: () => Picture, work: (stage: Stage, page: Page) => Promise<void>, how: Parameters<typeof Stage.open>[1] = {}, size?: Size) =>
  async () => {
    const stage = await Stage.open(picture(), how);
    try {
      await withPage(stage.address, (page) => work(stage, page), size);
    } finally {
      await stage.end();
    }
  };
const title = (page: Page, what: string): Promise<unknown> => page.waitForFunction((want) => document.title === want, what);

describe('the page', { concurrency: 4 }, () => {
  const opened: string[] = [];
  test(
    'it signs in once, stays signed in after a reload, and says so when a newer start has taken over',
    withSite(
      async (site: Site) => {
        await site.c.showPage();
        const address = opened[0]!,
          { port } = site.c;
        await withPage(address, async (page) => {
          await page.getByText('Your crew').first().waitFor();
          equal(new URL(page.url()).hash, '');
          await page.reload();
          await page.getByText('Your crew').first().waitFor();
          await withPage(address, async (other) => void (await other.getByText('This page is not signed in').waitFor()));
          await site.c.stop();
          await page.getByText(/^Offline since \d\d:\d\d$/).waitFor({ timeout: 10_000 });
          await site.start({ port });
          await page.getByText('MAW Cardcrew was started again').waitFor();
        });
      },
      { open: async (address) => void opened.push(address) },
    ),
  );

  test(
    'a request is written with the keyboard alone, while the crew goes on',
    withSite(
      async (site: Site) => {
        await site.c.showPage();
        await withPage(asked.pop()!, async (page) => {
          await page.getByRole('button', { name: 'New request' }).focus();
          await page.keyboard.press('Enter');
          await page.getByRole('heading', { name: 'What do you want built?' }).waitFor();
          await page.keyboard.type('A conv');
          site.card('C1', ['a.js']);
          await site.join();
          await page.locator('.seat').waitFor();
          await page.keyboard.type('erter');
          await page.keyboard.press('Tab');
          await page.keyboard.press('Space');
          await page.keyboard.press('Tab');
          await page.keyboard.press('Enter');
          await page.locator('dialog[open]').waitFor({ state: 'detached' });
          deepEqual(
            site.c.engine.db.all<{ text: string; prototype: number }>('select text, prototype from requests').map((row) => ({ ...row })),
            [{ text: 'A converter', prototype: 0 }],
          );
          await page.keyboard.press('Enter');
          await page.locator('dialog[open]').waitFor();
          equal(await page.getByLabel('Your request').inputValue(), '', 'the next one starts empty');
          await page.keyboard.press('Escape');
          await page.locator('dialog[open]').waitFor({ state: 'detached' });
        });
      },
      { open: async (address) => void asked.push(address) },
    ),
  );
  const asked: string[] = [];

  test(
    'a button does what it says',
    withSite(
      async (site: Site) => {
        // Red until the test says otherwise. The crew tests a broken project by itself once, and only after that is it quiet.
        const check = path.join(site.p.base, 'check.cjs');
        await writeFile(check, "console.log('it is red'); process.exit(1);");
        site.use(`node "${check.replaceAll('\\', '/')}"`);
        site.c.engine.mainBroken('not tested yet', site.now);
        await site.until(() => site.c.engine.db.text('broken_output').includes('it is red'));
        await site.c.showPage();
        await withPage(broken.pop()!, async (page) => {
          await page.getByText('it is red').waitFor();
          await writeFile(check, '');
          await page.getByRole('button', { name: 'Test again' }).click();
          await page.getByText('it is red').waitFor({ state: 'detached' });
          await page.getByRole('button', { name: 'Pause' }).click();
          await page.getByRole('button', { name: 'Go on' }).waitFor();
          equal(site.c.engine.db.number('paused'), 1);
        });
      },
      { open: async (address) => void broken.push(address) },
    ),
  );
  const broken: string[] = [];

  test(
    'whatever somebody writes stays text',
    withStage(
      () => {
        const bad = '<img src=x onerror=alert(1)><script>alert(2)</script>';
        return busyPicture({
          cards: [card('C1', bad, '', { state: 'working', place: 'seat:maple', worker: 'maple' })],
          chats: [chat('maple', 'working', { job: 'C1' })],
          needs: [{ id: 'broken', kind: 'broken', output: bad, note: null }],
          project: { id: 'p1', name: bad, root: bad, branch: bad },
        });
      },
      async (_stage, page) => {
        await page.locator('.cell .card').click();
        await page.getByRole('heading', { name: '<img src=x onerror=alert(1)>' }).last().waitFor();
        equal(await page.locator('img, body script').count(), 0);
        match(await page.locator('pre').innerText(), /<script>alert\(2\)<\/script>/);
      },
    ),
  );

  test(
    'the title of the tab counts what needs the owner',
    withStage(
      () => busyPicture(),
      async (stage, page) => {
        await title(page, `(${NEEDS.length}) converter`);
        stage.show({ needs: NEEDS.slice(0, 1) });
        await title(page, '(1) converter');
        stage.show({ needs: [] });
        await title(page, 'converter');
        await page.getByText('Nothing right now.').waitFor();
      },
    ),
  );

  test(
    'every point unfolds, and stays so while the picture changes',
    withStage(
      () => busyPicture(),
      async (stage, page) => {
        const calls = page.locator('.call');
        await calls.first().waitFor();
        equal(await calls.count(), NEEDS.length);
        equal(await page.locator('.call.open').count(), 1, 'the first one is open');
        for (let n = 1; n < NEEDS.length; n++) {
          await calls.nth(n).getByRole('button').first().click();
          await page.waitForFunction((at) => document.querySelectorAll('.call')[at]?.classList.contains('open'), n);
          ok((await calls.nth(n).locator('.more').innerText()).length > 5, NEEDS[n]!.kind);
        }
        stage.show({ needs: NEEDS.slice(3) });
        await title(page, `(${NEEDS.length - 3}) converter`);
        match(await page.locator('.call.open').innerText(), /3 ideas/);
        await page.locator('.call.open h3 button').click();
        equal(await page.locator('.call.open').count(), 0);
      },
    ),
  );

  test(
    'the focus stays on a card that travels, and a refusal is said in words',
    withStage(
      () => busyPicture(),
      async (stage, page) => {
        const seat = page.locator('.seat', { hasText: 'maple' });
        await seat.getByRole('button', { name: 'List of units' }).focus();
        stage.show({ cards: stage.picture.cards.map((one) => (one.id === 'C1' ? { ...one, checking: true } : one)) });
        await seat.locator('.cell').nth(1).locator('.card').waitFor();
        await page.keyboard.press('Enter');
        await page.getByRole('button', { name: 'Take back' }).click();
        await page.getByText('Not now, because of this.').waitFor();
        deepEqual(stage.pressed, [['take-back', { card: 'C1', try: 1 }]]);
      },
      { answer: { ok: false, text: 'Not now, because of this.' } },
    ),
  );

  test(
    'all cards stand on a page of their own, by their feature',
    withStage(
      () => busyPicture(),
      async (_stage, page) => {
        await page.getByRole('button', { name: 'All cards' }).click();
        await page.getByRole('heading', { name: /^Other cards/ }).waitFor();
        equal(await page.locator('.all .card').count(), 12);
      },
    ),
  );

  test(
    'silence counts as offline too, and the page comes back by itself',
    withStage(
      () => quietPicture(),
      async (_stage, page) => {
        await page.getByText('Live', { exact: true }).last().waitFor();
        const begun = performance.now();
        await page.getByText(/^Offline since/).waitFor({ timeout: 12_000 });
        ok(performance.now() - begun < 10_000);
        await page.locator('.live:not(.off)').waitFor();
      },
      { beatMs: 60_000 },
    ),
  );

  for (const width of [380, 760, 1100, 1400])
    test(
      `nothing is cut off at a width of ${width}`,
      withStage(
        () => busyPicture(),
        async (_stage, page) => {
          await page.locator('.card').first().waitFor();
          const wide = (): Promise<string[]> =>
            page.evaluate(() =>
              [...document.querySelectorAll('body *')]
                .filter(
                  (one) =>
                    !one.closest('svg, pre') && one.scrollWidth > one.clientWidth + 1 && one.clientWidth > 0 && getComputedStyle(one).display !== 'inline',
                )
                .map((one) => `${one.tagName}.${one.className} ${one.scrollWidth} > ${one.clientWidth}`),
            );
          for (const [n, { id }] of NEEDS.entries()) {
            if (n) await page.locator('.call').nth(n).getByRole('button').first().click();
            deepEqual(await wide(), [], id);
          }
          await page.getByRole('button', { name: 'All cards' }).click();
          deepEqual(await wide(), []);
        },
        {},
        { width, height: 900 },
      ),
    );
});
