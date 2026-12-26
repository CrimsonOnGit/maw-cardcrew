// A real browser for the tests: the Chrome of this PC, without a window.
import { deepEqual } from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import { Keys } from '../src/coordinator/keys.ts';
import { Live } from '../src/coordinator/live.ts';
import { ownPages } from '../src/coordinator/pages.ts';
import type { Picture } from '../src/coordinator/picture.ts';
import { Server } from '../src/coordinator/server.ts';
import { DeskWorld } from './desk.ts';

let browser: Promise<Browser> | undefined;
export const endBrowser = async (): Promise<void> => (await browser)?.close();

/** Opens a page in a browser of its own, and complains about everything that goes wrong in it. */
export async function withPage(address: string, work: (page: Page) => Promise<void>, size = { width: 1400, height: 900 }): Promise<void> {
  const context = await (await (browser ??= chromium.launch({ channel: 'chrome' }))).newContext({ viewport: size, reducedMotion: 'reduce' }),
    wrong: string[] = [];
  context.setDefaultTimeout(15_000);
  try {
    const page = await context.newPage();
    page.on('pageerror', (error) => wrong.push(String(error)));
    // That nobody answers, or that a key is not good any more, belongs to some of the tests.
    page.on('console', (said) => said.type() === 'error' && !said.text().startsWith('Failed to load resource') && wrong.push(said.text()));
    page.on('dialog', (dialog) => (wrong.push(`a dialog: ${dialog.message()}`), void dialog.dismiss()));
    await page.goto(address);
    await work(page);
    deepEqual(wrong, []);
  } finally {
    await context.close();
  }
}

/** answer: what every button gets, or what the button of this name gets. */
type Answer = object | ((name: string, body: object) => object);
const BUTTONS = [
  ...['first-version', 'first-version/look', 'commands', 'commands/copy', 'code', 'chats', 'plan', 'plan/approve', 'plan/answer', 'accept', 'refuse'],
  ...['request', 'request/change', 'request/drop', 'report', 'take-back', 'drop', 'alone', 'pause', 'chat/gone', 'line/adopt', 'list-done'],
  ...['feature', 'try/open', 'try/run', 'try/stop', 'try/folder', 'folder', 'folder/setup'],
  ...['stage', 'later/drop', 'later/end', 'idea/add', 'idea/drop', 'idea/open', 'idea/plan', 'judge', 'card', 'card/again'],
  ...['test-main', 'note-done', 'line/go', 'line/restore', 'away/seen', 'chat/remove', 'chat/out'],
];

/** The page with a picture that the test makes up, and without anything behind it. */
export class Stage {
  picture: Picture;
  /** What the buttons have sent. */
  readonly pressed: [string, unknown][] = [];
  readonly live: Live;
  readonly #button = new EventEmitter();
  readonly #end: (() => Promise<unknown>)[] = [];
  address = '';
  private constructor(picture: Picture, beatMs: number) {
    this.picture = picture;
    this.live = new Live(() => this.picture, { gapMs: 20, beatMs });
  }
  static async open(picture: Picture, { beatMs = 5000, answer = { ok: true } as Answer } = {}): Promise<Stage> {
    const stage = new Stage(picture, beatMs),
      dir = await mkdtemp(path.join(tmpdir(), 'page ')),
      d = new DeskWorld(),
      keys = await Keys.open(dir, d.w.e.db);
    const press = (name: string) => (body: object) => (
      stage.pressed.push([name, body]),
      stage.#button.emit('pressed'),
      typeof answer === 'function' ? (answer as (name: string, body: object) => object)(name, body) : answer
    );
    const server = await Server.open(
      {
        project: 'p1',
        keys,
        desk: d.desk,
        side: { before: async () => ({}), after: async () => {} },
        help: () => '',
        run: async () => null,
        join: () => Promise.reject(new Error('nobody joins')),
        owner: Object.fromEntries(BUTTONS.map((name) => [name, press(name)])),
        live: stage.live,
        pages: await ownPages(),
        show: async () => {},
        log: console.error,
      },
      0,
    );
    stage.address = `http://127.0.0.1:${server.port}/#${keys.ticket()}`;
    stage.#end.push(
      async () => (stage.live.end(), d.desk.end()),
      () => server.close(),
      () => rm(dir, { recursive: true, force: true }),
    );
    return stage;
  }
  /**
   * Exactly this has been sent since the last time, apart from what the page only reads. A click is over before its
   * message is here, and two messages may overtake each other: so this waits for them, and their order does not count.
   */
  async sent(expected: [name: string, body: object][], reads: string[] = []): Promise<void> {
    const here = () => this.pressed.filter(([name]) => !reads.includes(name)),
      sorted = (all: [string, unknown][]) => all.toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)),
      signal = AbortSignal.timeout(10_000);
    while (here().length < expected.length && !signal.aborted) await once(this.#button, 'pressed', { signal }).catch(() => {});
    deepEqual(sorted(here()), sorted(expected));
    this.pressed.length = 0;
  }
  show(change: Partial<Picture>): void {
    this.picture = { ...this.picture, ...change };
    this.live.changed();
  }
  /** Something else changes, and the page has drawn it. */
  async redraw(page: Page): Promise<void> {
    const name = `${this.picture.project.name}.`;
    this.show({ project: { ...this.picture.project, name } });
    await page.locator('h1', { hasText: name }).waitFor({ state: 'attached' });
  }
  async end(): Promise<void> {
    for (const one of this.#end) await one();
  }
}

export const withStage =
  (
    picture: () => Picture,
    work: (stage: Stage, page: Page) => Promise<void>,
    how: Parameters<typeof Stage.open>[1] = {},
    size?: Parameters<typeof withPage>[2],
  ) =>
  async (): Promise<void> => {
    const stage = await Stage.open(picture(), how);
    try {
      await withPage(stage.address, (page) => work(stage, page), size);
    } finally {
      await stage.end();
    }
  };

/** Everything on the page that is wider than its place. */
export const cutOff = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll('body *')]
      .filter((one) => !one.closest('svg, pre') && one.scrollWidth > one.clientWidth + 1 && one.clientWidth > 0 && getComputedStyle(one).display !== 'inline')
      .map((one) => `${one.tagName}.${one.className} ${one.scrollWidth} > ${one.clientWidth}`),
  );
