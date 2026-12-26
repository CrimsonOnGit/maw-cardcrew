// A real browser for the tests: the Chrome of this PC, without a window.
import { deepEqual } from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright-core';
import { Keys } from '../src/coordinator/keys.ts';
import { Live } from '../src/coordinator/live.ts';
import { pagesIn } from '../src/coordinator/pages.ts';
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

/** The page with a picture that the test makes up, and without anything behind it. */
export class Stage {
  picture: Picture;
  /** What the buttons have sent. */
  readonly pressed: [string, unknown][] = [];
  readonly live: Live;
  readonly #end: (() => Promise<unknown>)[] = [];
  address = '';
  private constructor(picture: Picture, beatMs: number) {
    this.picture = picture;
    this.live = new Live(() => this.picture, { gapMs: 20, beatMs });
  }
  static async open(picture: Picture, { beatMs = 5000, answer = { ok: true } as object } = {}): Promise<Stage> {
    const stage = new Stage(picture, beatMs),
      dir = await mkdtemp(path.join(tmpdir(), 'page ')),
      d = new DeskWorld(),
      keys = await Keys.open(dir, d.w.e.db);
    const press = (name: string) => (body: object) => (stage.pressed.push([name, body]), answer);
    const server = await Server.open(
      {
        project: 'p1',
        keys,
        desk: d.desk,
        side: { before: async () => ({}), after: async () => {} },
        help: () => '',
        join: () => Promise.reject(new Error('nobody joins')),
        owner: Object.fromEntries(
          ['take-back', 'drop', 'request', 'report', 'alone', 'pause', 'chat/gone', 'line/adopt', 'list-done'].map((name) => [name, press(name)]),
        ),
        live: stage.live,
        pages: await pagesIn(fileURLToPath(new URL('../src/board/', import.meta.url))),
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
  show(change: Partial<Picture>): void {
    this.picture = { ...this.picture, ...change };
    this.live.changed();
  }
  async end(): Promise<void> {
    for (const one of this.#end) await one();
  }
}
