// "Needs you" and what stands beside the crew, in a real browser: every button sends what it says.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import type { Page } from 'playwright-core';
import type { CardPage } from '../src/coordinator/card-page.ts';
import type { Need, Picture } from '../src/coordinator/picture.ts';
import { cutOff, endBrowser, withStage } from './browser.ts';
import { busyPicture, card, chat, LONG, NEEDS, NIGHT, quietPicture, wish, WISHES } from './busy.ts';

after(endBrowser);

const only = (kind: Need['kind'], more: Partial<Picture> = {}): Picture => busyPicture({ needs: NEEDS.filter((need) => need.kind === kind), ...more });
const call = (page: Page) => page.locator('.call.open');
const press = (page: Page, name: string): Promise<void> => call(page).getByRole('button', { name, exact: true }).click();
const PAGE: CardPage = {
  ...{ card: 'C3', try: 1, goal: 'Swap both units with one click.', context: 'People often go back and forth.', lines: ['km and m swap.'] },
  ...{
    change: ['src/swap.js'],
    rely: ['src/units.js'],
    check: 'node --test',
    bug: null,
    tries: [{ who: 'cedar', text: 'sent it back: It forgets the number.' }],
  },
  ...{
    note: 'All units are covered.',
    by: 'maple',
    reviews: [],
    files: ['src/swap.js'],
    diff: '--- a/src/swap.js\n+++ b/src/swap.js\n@@ -1 +1 @@\n-old\n+new',
  },
  ...{ cut: false, saved: false, packages: [], locked: [], protected: [] },
};
/** What the page only reads. */
const READS = ['card', 'code'];

/** The guide to the first result is over. */
const CREW = { cards: [card('C1', 'One', '')], chats: [chat('aspen', 'waiting', { role: 'planner' }), chat('maple', 'waiting')] };

describe('what needs the owner', { concurrency: 4 }, () => {
  /** Each point with its buttons, and what they send. */
  const POINTS: [Need['kind'], [button: string, name: string, body: object][]][] = [
    ['commands', [['Allow', 'accept', { plan: 1 }], ['Send back', 'refuse', { plan: 1 }]]], // prettier-ignore
    ['broken', [['It is repaired', 'note-done', {}]]], // prettier-ignore
    ['line', [['Take them over', 'line/adopt', {}], ['Put main back', 'line/restore', {}]]], // prettier-ignore
    ['folder', [['Try again', 'folder', {}]]],
    ['packages', [['Install the new packages', 'folder/setup', {}]]],
    ['list', [['Done', 'list-done', { item: 1 }]]],
    ['wake', [['It’s gone', 'chat/gone', { chat: 'fern' }]]],
    ['silent', [['Out of hours: give its job to others', 'chat/out', { chat: 'maple' }]]],
    ['ideas', [['Plan them now', 'idea/plan', { ids: [1, 2, 3] }]]],
    ['prototype', [['Go on without trying', 'stage', { goal: 1, text: '' }], ['That is enough', 'later/end', { goal: 1 }], ['Take “Weights” off the list', 'later/drop', { goal: 1, line: 0, text: 'Weights' }]]], // prettier-ignore
    ['stage', [['Take “Colours” off the list', 'later/drop', { goal: 1, line: 1, text: 'Colours' }], ['Leave “Sounds” out', 'idea/drop', { id: 3 }], ['That is enough', 'later/end', { goal: 1 }]]], // prettier-ignore
  ];
  for (const [kind, buttons] of POINTS)
    test(
      `${kind}: ${buttons.map(([button]) => button).join(', ')}`,
      withStage(
        () => only(kind),
        async (stage, page) => {
          for (const [button] of buttons) await press(page, button);
          await stage.sent(buttons.map(([, name, body]) => [name, body]));
        },
      ),
    );

  test(
    'a chat without a sign: for how long, and what to write there',
    withStage(
      () => only('silent'),
      async (_, page) => {
        match(await call(page).innerText(), /maple has probably stopped[^]*no sign for 15 minutes[^]*Freebuff[^]*continue/);
        match(await page.locator('.seat', { hasText: 'maple' }).innerText(), /building\s+for 25 minutes\s+no sign for 15 minutes/);
      },
    ),
  );

  test(
    'git’s own words, and work that somebody has taken out of the store',
    withStage(
      () => only('line', { needs: [{ id: 'line', kind: 'line', why: 'git', text: 'no space left', lost: false, commits: [] }] }),
      async (stage, page) => {
        match(await call(page).innerText(), /no space left/);
        await press(page, 'Try again');
        stage.show({ needs: [{ id: 'line', kind: 'line', why: 'moved', text: '', lost: true, commits: [] }] });
        await call(page).getByText('finished work is no longer part of it').waitFor();
        equal(await call(page).getByRole('button', { name: 'Take them over' }).count(), 0);
        await press(page, 'Put main back');
        await stage.sent([
          ['line/go', {}],
          ['line/restore', {}],
        ]);
      },
    ),
  );

  test(
    'a repair that the crew does by itself needs nobody, and its plan is one point and not two',
    withStage(
      () =>
        quietPicture({
          ...CREW,
          broken: { output: 'no key', step: 'answer', cards: [] },
          needs: [{ id: 'plan:1', kind: 'plan', plan: 1, about: 'repair', changes: [] }],
        }),
      async (stage, page) => {
        match(await call(page).innerText(), /A repair needs your yes[^]*Read the plan/);
        const now = page.locator('.now-line');
        match(await now.innerText(), /The crew is repairing something[^]*Your yes to the plan/);
        equal(await now.locator('li[aria-current=step]').innerText(), 'Your yes to the plan');
        await now.getByText('Details').click();
        await now.getByText('no key').waitFor();
        await now.getByRole('button', { name: 'Test again' }).click();
        await stage.sent([['test-main', {}]]);
      },
    ),
  );

  test(
    'the next stage: what was built, what is open, and a wish that goes with it',
    withStage(
      () => only('stage'),
      async (stage, page) => {
        match(
          await call(page).innerText(),
          /Stage 2 is nearly built[^]*Type numbers[^]*Works[^]*C6 Dark look[^]*Weights[^]*What you saved for it[^]*Dark mode[^]*Sounds/,
        );
        await call(page).getByLabel('What should change first?').fill('Bigger letters.');
        await stage.redraw(page);
        await press(page, 'Plan the next stage');
        await stage.sent([['stage', { goal: 1, text: 'Bigger letters.' }]], READS);
        await press(page, 'Type numbers');
        await page.locator('dialog .feature-sheet').waitFor();
      },
    ),
  );

  test(
    'a planner gave a request back: change it, drop it, or bring another planner',
    withStage(
      () =>
        only('given back', {
          needs: [{ id: 'back', kind: 'given back', about: 'request:7', reasons: ['Too vague.'] }],
          requests: [{ id: 7, kind: 'goal', text: 'Something nice', state: 'waiting', by: '' }],
        }),
      async (stage, page) => {
        match(await call(page).innerText(), /Something nice[^]*Too vague\./);
        await press(page, 'Drop it');
        await press(page, 'Change the request');
        await page.getByRole('heading', { name: 'Change your request' }).waitFor();
        await page.keyboard.press('Escape');
        await press(page, 'New planner line');
        await page.locator('dialog').getByRole('heading', { name: 'Your planner' }).waitFor();
        await stage.sent([['request/drop', { id: 7 }]], READS);
      },
      { answer: { ok: true, text: 'join K7Q2', folder: 'C:/converter', setting: { do: '', text: '' }, most: 0 } },
    ),
  );

  test(
    'a card that fails again and again',
    withStage(
      () => busyPicture({ needs: [{ id: 'again:C8', kind: 'again', card: 'C8', feature: '' }] }),
      async (stage, page) => {
        await press(page, 'Let the planner cut it again');
        await press(page, 'Drop');
        await press(page, 'What was tried');
        await page.locator('dialog').getByText('It forgets the number.').waitFor();
        await stage.sent(
          [
            ['card/again', { card: 'C8' }],
            ['drop', { card: 'C8' }],
          ],
          READS,
        );
      },
      { answer: (name) => ({ ok: true, ...(name === 'card' ? { ...PAGE, card: 'C8' } : {}) }) },
    ),
  );
});

describe('a card at the side', { concurrency: 4 }, () => {
  const answer = (name: string): object => ({ ok: true, ...(name === 'card' ? PAGE : {}) }),
    dialog = (page: Page) => page.locator('dialog');
  test(
    'the owner reviews it with everything in sight',
    withStage(
      () => only('review'),
      async (stage, page) => {
        await press(page, 'Look at it');
        await dialog(page).getByText('Swap both units with one click.').waitFor();
        const text = await dialog(page).innerText();
        for (const one of [
          'People often go back and forth.',
          'km and m swap.',
          'cedar',
          'It forgets the number.',
          'maple',
          'All units are covered.',
          'node --test',
        ])
          ok(text.includes(one), one);
        deepEqual(await dialog(page).locator('.diff .more').allTextContents(), ['+new\n']);
        await dialog(page).getByLabel('What should be different?').fill('Keep the number.');
        await dialog(page).getByRole('button', { name: 'Send back' }).click();
        await page.locator('dialog[open]').waitFor({ state: 'detached' });
        await press(page, 'Look at it');
        await dialog(page).getByRole('button', { name: 'Approve' }).click();
        await page.locator('dialog[open]').waitFor({ state: 'detached' });
        await stage.sent(
          [
            ['judge', { card: 'C3', try: 1, works: false, text: 'Keep the number.' }],
            ['judge', { card: 'C3', try: 1, works: true }],
          ],
          READS,
        );
      },
      { answer },
    ),
  );
  test(
    'new packages are named before anything of them runs',
    withStage(
      () => busyPicture({ needs: [{ id: 'click:C5', kind: 'click', card: 'C5' }] }),
      async (stage, page) => {
        await press(page, 'Look at it');
        await dialog(page).getByText('left-pad 1.0.0', { exact: true }).waitFor();
        match(await dialog(page).innerText(), /1 entries|1 entry/);
        match(await dialog(page).innerText(), /\.github\/build\.yml/);
        await dialog(page).getByRole('button', { name: 'Allow' }).click();
        await page.locator('dialog[open]').waitFor({ state: 'detached' });
        await press(page, 'Look at it');
        await dialog(page).getByLabel('What should be different?').fill('Without it.');
        await dialog(page).getByRole('button', { name: 'Send back' }).click();
        await page.locator('dialog[open]').waitFor({ state: 'detached' });
        await stage.sent(
          [
            ['accept', { card: 'C5', try: 1 }],
            ['refuse', { card: 'C5', try: 1, text: 'Without it.' }],
          ],
          READS,
        );
      },
      {
        answer: (name) => ({
          ok: true,
          ...(name === 'card'
            ? { ...PAGE, card: 'C5', packages: ['left-pad 1.0.0'], locked: ['node_modules/left-pad 1.0.0'], protected: ['.github/build.yml'] }
            : {}),
        }),
      },
    ),
  );
  test(
    'when the card moves on, its page is fetched again and the old question is gone',
    withStage(
      () => only('review'),
      async (stage, page) => {
        await press(page, 'Look at it');
        await dialog(page).getByRole('button', { name: 'Approve' }).waitFor();
        equal(stage.pressed.length, 1);
        stage.show({ cards: stage.picture.cards.map((one) => (one.id === 'C3' ? { ...one, try: 2 } : one)) });
        await dialog(page).getByRole('button', { name: 'Approve' }).waitFor({ state: 'detached' });
        await stage.sent([
          ['card', { card: 'C3' }],
          ['card', { card: 'C3' }],
        ]);
      },
      { answer },
    ),
  );
});

describe('beside the crew', { concurrency: 4 }, () => {
  test(
    'one box for everything: broken, to be built, or for later',
    withStage(
      () => quietPicture({ ...CREW, nextStage: 2 }),
      async (stage, page) => {
        const box = page.getByRole('region', { name: 'Tell the crew' }),
          line = box.getByLabel('Your message'),
          send = async (words: string, button: string): Promise<void> => {
            await line.fill(words);
            await box.getByRole('button', { name: button }).click();
            await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('.tell textarea')!.value === '');
          };
        await box.getByRole('button', { name: 'Build this' }).click();
        await send('It is blue', 'Something is broken');
        await send('A clear button', 'Build this');
        await send('Sounds', 'Save for stage 2');
        await stage.sent([
          ['report', { text: 'It is blue', pictures: [] }],
          ['request', { text: 'A clear button', pictures: [], prototype: false }],
          ['idea/add', { text: 'Sounds' }],
        ]);
        stage.show({ nextStage: null });
        await box.getByRole('button', { name: 'Save for stage 2' }).waitFor({ state: 'detached' });
      },
    ),
  );
  test(
    'what became of each message, and what can still be done with it',
    withStage(
      () => quietPicture({ ...CREW, nextStage: 2, wishes: WISHES, requests: [{ id: 8, kind: 'goal', text: 'A clear button', state: 'waiting', by: '' }] }),
      async (stage, page) => {
        const box = page.getByRole('region', { name: 'Tell the crew' }),
          one = (text: string) => box.locator('li', { hasText: text });
        await box.getByText('Older (4)').click();
        for (const [text, words] of [
          ['The sum is wrong', /with 2 pictures\s+Comes first\. aspen plans the repair\s+Change$/],
          ['A clear button', /Comes next\. Waits for a planner\s+Change\s*Drop it$/],
          ['Dark mode', /Saved for later\. It needs the colours first\.\s+Plan it now/],
          ['Sounds', /Saved for stage 2/],
          ['Export as a table', /Is being built: C6, C7$/],
          ['Printing', /Not planned\. Nobody prints\.\s+Open it again$/],
          ['A tray icon', /You crossed it out/],
          ['It hangs', /Repaired with C9$/],
        ] as const)
          match((await one(text).innerText()).trim(), words);
        await box.getByRole('button', { name: 'Cross out “Dark mode”' }).click();
        await one('Sounds').getByRole('button', { name: 'Plan it now' }).click();
        await one('Printing').getByRole('button', { name: 'Open it again' }).click();
        await one('A clear button').getByRole('button', { name: 'Drop it' }).click();
        await stage.sent([
          ['idea/drop', { id: 1 }],
          ['idea/plan', { ids: [3] }],
          ['idea/open', { id: 5 }],
          ['request/drop', { id: 8 }],
        ]);
        await one('A clear button').getByRole('button', { name: 'Change' }).click();
        equal(await page.locator('dialog').getByLabel('Your request').inputValue(), 'A clear button');
      },
    ),
  );
  test(
    'a long message shows how it begins, and the rest after a click',
    withStage(
      () => quietPicture({ ...CREW, wishes: [wish(1, 'build', `A game ${'with many words '.repeat(60)}and an end`, 'done', { cards: ['C1'] })] }),
      async (_, page) => {
        const one = page.locator('.told-list li');
        ok((await one.innerText()).length < 260);
        ok(!(await one.getByText('and an end').isVisible()));
        await one
          .getByText(/^A game/)
          .first()
          .click();
        await one.getByText('and an end').waitFor();
        await one.getByText('Finished with C1').waitFor();
      },
    ),
  );
  test(
    'a message that was refused is not lost',
    withStage(
      () => quietPicture(CREW),
      async (_, page) => {
        await page.getByLabel('Your message').fill('Too long');
        await page.getByRole('button', { name: 'Build this' }).click();
        await page.getByText('Not like this.').waitFor();
        equal(await page.getByLabel('Your message').inputValue(), 'Too long');
      },
      { answer: { ok: false, text: 'Not like this.' } },
    ),
  );
  test(
    'what happened without the owner, until it is read',
    withStage(
      () => busyPicture(),
      async (stage, page) => {
        const box = page.getByRole('region', { name: 'While you were away' });
        match(
          await box.innerText(),
          /2 cards finished[^]*C10 Number field[^]*Stage 2: Weights[^]*found by cedar and repaired[^]*not finished yet[^]*Themes[^]*points wait/,
        );
        await box.getByRole('button', { name: 'Got it' }).click();
        await stage.sent([['away/seen', {}]]);
        stage.show({ away: null });
        await box.waitFor({ state: 'detached' });
      },
    ),
  );
  test(
    'the switch says when a night will not get far',
    withStage(
      () => quietPicture({ alone: true, limit: { text: '', useful: 3, here: 1 }, chats: [chat('maple', 'working')], away: NIGHT }),
      async (stage, page) => {
        const box = page.locator('.away');
        await box.getByText('only 1 building chat is here').waitFor();
        match(await box.innerText(), /no planner is here/);
        stage.show({ limit: { text: '', useful: 3, here: 3 }, chats: [chat('aspen', 'waiting', { role: 'planner' })] });
        await box.locator('.warns').waitFor({ state: 'detached' });
        await box.getByRole('button', { name: 'Ask me each time' }).click();
        await stage.sent([['alone', { on: false }]]);
      },
    ),
  );
  test(
    'the crew pauses and goes on',
    withStage(
      () => quietPicture(),
      async (stage, page) => {
        await page.getByRole('button', { name: 'Pause', exact: true }).click();
        await stage.sent([['pause', { on: true }]]);
        stage.show({ paused: true });
        await page.getByRole('button', { name: 'Go on', exact: true }).click();
        await stage.sent([['pause', { on: false }]]);
      },
    ),
  );
  test(
    'a problem with pictures, chosen and pasted',
    withStage(
      () => quietPicture({ ...CREW, nextStage: 2 }),
      async (stage, page) => {
        const box = page.locator('.tell');
        await box.getByLabel('Your message').fill('It is blue.');
        const field = box.locator('input[type=file]'),
          png = { name: 'blue.png', mimeType: 'image/png', buffer: Buffer.from('one') };
        await field.setInputFiles([png]);
        await box.getByText('blue.png').waitFor();
        await field.setInputFiles([{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }]);
        await page.getByText('That is no picture').waitFor();
        await page.evaluate(() => {
          const data = new DataTransfer();
          data.items.add(new File(['two'], 'pasted.png', { type: 'image/png' }));
          document.querySelector('.tell textarea')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
        });
        await box.getByText('pasted.png').waitFor();
        await field.setInputFiles([png, png]);
        await page.getByText('Three pictures at most.').waitFor();
        await box.getByRole('button', { name: 'Take “blue.png” away' }).click();
        equal(await box.getByLabel('Your message').inputValue(), 'It is blue.', 'what was written stays');
        match(await box.innerText(), /Every chat and its AI provider can see it/);
        await box.getByRole('button', { name: 'Save for stage 2' }).click();
        await page.getByText('What you save for later keeps no pictures').waitFor();
        await box.getByRole('button', { name: 'Something is broken' }).click();
        await box.getByText('pasted.png').waitFor({ state: 'detached' });
        await stage.sent([['report', { text: 'It is blue.', pictures: [Buffer.from('two').toString('base64')] }]]);
      },
    ),
  );
});

for (const width of [380, 1400])
  test(
    `nothing is cut off at ${width}`,
    withStage(
      () => only('stage'),
      async (stage, page) => {
        await call(page).waitFor();
        await page.evaluate(() => ['--text', '--head'].forEach((name) => document.documentElement.style.setProperty(name, 'Verdana, "DejaVu Sans"')));
        await page.getByText('Older (4)').click();
        deepEqual(await cutOff(page), []);
        stage.show({ needs: [{ id: 'click:C5', kind: 'click', card: 'C5' }] });
        await press(page, 'Look at it');
        await page.locator('dialog .diff').waitFor();
        deepEqual(await cutOff(page), []);
      },
      {
        answer: (name) => ({
          ok: true,
          ...(name === 'card'
            ? { ...PAGE, card: 'C5', goal: LONG, change: [LONG], files: [LONG], packages: [LONG], protected: [LONG], tries: [{ who: 'you', text: LONG }] }
            : {}),
        }),
      },
      { width, height: 900 },
    ),
  );
