// The picture for the page: after every change, but not more often than an eye needs it.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import { test } from 'node:test';
import { Live } from '../src/coordinator/live.ts';
import { soon } from './desk.ts';

/** What has arrived since the last look. */
function linesOf(stream: PassThrough): any[] {
  let text = '';
  for (let part; (part = stream.read()) !== null;) text += part;
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

test('many changes at once make one picture, and the last one shows how it is', async () => {
  let n = 0,
    drawn = 0;
  const live = new Live(() => (drawn++, { n }), { gapMs: 60, beatMs: 10_000 }),
    page = new PassThrough();
  live.follow(page);
  for (; n < 50; n++) live.changed();
  await soon(30);
  deepEqual(
    linesOf(page).map((line) => line.n),
    [0],
  );
  await soon(70);
  deepEqual(
    linesOf(page).map((line) => line.n),
    [50],
  );
  equal(drawn, 2);
  live.end();
});

test('without a change a picture comes now and then, so that the page knows that somebody is there', async () => {
  const live = new Live(() => ({}), { gapMs: 5, beatMs: 40 }),
    page = new PassThrough();
  live.follow(page);
  await soon(150);
  const count = linesOf(page).length;
  ok(count >= 3 && count <= 5, String(count));
  live.end();
});

test('while nobody looks, no picture is drawn', async () => {
  let drawn = 0;
  const live = new Live(() => ({ drawn: drawn++ }), { gapMs: 5, beatMs: 10 }),
    page = new PassThrough();
  live.changed();
  await soon(50);
  equal(drawn, 0);
  live.follow(page);
  page.destroy();
  await soon(20);
  const until = drawn;
  live.changed();
  await soon(50);
  equal(drawn, until, 'the page was closed');
  live.end();
});

test('a page that does not read gets no pile of old pictures, and later the newest one', async () => {
  let n = 0;
  const got: number[] = [];
  let go: (() => void) | undefined;
  const slow = new Writable({
    highWaterMark: 1,
    write: (part, _encoding, done) => {
      got.push(JSON.parse(String(part)).n);
      go = done;
    },
  });
  const live = new Live(() => ({ n }), { gapMs: 5, beatMs: 10_000 });
  live.follow(slow);
  for (n = 1; n <= 10; n++) {
    live.changed();
    await soon(10);
  }
  equal(slow.writableLength < 200, true);
  n = 11;
  go!();
  await soon(30);
  deepEqual(got, [0, 11]);
  live.end();
});

test('a page that was slow once sees the next change too', async () => {
  let n = 0;
  const page = new PassThrough({ highWaterMark: 1 }),
    live = new Live(() => ({ n }), { gapMs: 5, beatMs: 10_000 });
  const numbers = (): number[] => linesOf(page).map((line) => line.n);
  live.follow(page);
  await soon();
  deepEqual(numbers(), [0]);
  await soon();
  deepEqual(numbers(), [], 'it has missed nothing, so nothing comes');
  for (n = 1; n <= 3; n++) {
    live.changed();
    await soon(40);
    deepEqual(numbers(), [n]);
    await soon();
  }
  live.end();
});

test('each picture has a higher number, so that the page can tell which one is newer', () => {
  const live = new Live(() => ({})),
    [one, two] = [JSON.parse(live.picture()), JSON.parse(live.picture())];
  ok(two.seq > one.seq);
});

test('a page whose connection breaks harms nobody', async () => {
  const live = new Live(() => ({}), { gapMs: 5, beatMs: 10_000 }),
    broken = new PassThrough(),
    other = new PassThrough();
  live.follow(broken);
  live.follow(other);
  linesOf(other);
  broken.destroy(new Error('ECONNRESET'));
  live.changed();
  await soon(40);
  equal(linesOf(other).length, 1);
  live.end();
});

test('all pages see the same picture, drawn once', async () => {
  let drawn = 0;
  const live = new Live(() => ({ drawn: ++drawn }), { gapMs: 10, beatMs: 10_000 }),
    one = new PassThrough(),
    two = new PassThrough();
  live.follow(one);
  live.follow(two);
  linesOf(one);
  linesOf(two);
  const before = drawn;
  live.changed();
  await soon(40);
  deepEqual(linesOf(one), linesOf(two));
  equal(drawn, before + 1);
  live.end();
  equal(one.writableEnded && two.writableEnded, true);
});
