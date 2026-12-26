// Who may do what: the key of the owner, the keys of the chats, the codes for joining, and the folder in which all of it lies.
import { deepEqual, equal, match, notEqual, rejects } from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Codes, Keys } from '../src/coordinator/keys.ts';
import { chatKey, projectId, proofKey, saveChatKey, stateRoot } from '../src/shared/state.ts';
import { H, World } from './world.ts';
import { windows } from './repo.ts';

const withFolder = (work: (dir: string) => Promise<void>) => async (): Promise<void> => {
  const dir = await mkdtemp(path.join(tmpdir(), 'keys é '));
  try {
    await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};
const joined = (w: World, code: string, now = 0): { id: string; key: string } => {
  const chat = w.e.join(code, '', '', now);
  if (!chat.ok) throw new Error(chat.code);
  return chat;
};

test(
  'a ticket for the page is good once, and for ten minutes',
  withFolder(async (dir) => {
    const keys = await Keys.open(dir, new World([]).e.db),
      [one, two] = [keys.ticket(100), keys.ticket(100)];
    notEqual(one, two);
    match(one, /^[\w-]{40,}$/);
    notEqual(one, keys.owner);
    equal(keys.trade('x', 100), false);
    equal(keys.trade(one, 100 + 600), true);
    equal(keys.trade(one, 101), false);
    equal(keys.trade(two, 101 + 600), false);
  }),
);

// ---- the folder ----

test('the state of a project lies outside of it, where each system keeps such things', () => {
  equal(stateRoot('win32', { LOCALAPPDATA: 'D:\\Zoë\\Local' }, 'C:\\Users\\Zoë'), 'D:\\Zoë\\Local\\maw-cardcrew');
  equal(stateRoot('win32', {}, 'C:\\Users\\Zoë'), 'C:\\Users\\Zoë\\AppData\\Local\\maw-cardcrew');
  equal(stateRoot('linux', {}, '/home/zoë'), '/home/zoë/.local/share/maw-cardcrew');
});

test(
  'the id of a project is its folder name and a part that belongs to its place',
  withFolder(async (dir) => {
    const one = path.join(dir, 'one', 'My game'),
      two = path.join(dir, 'two', 'My game');
    await mkdir(one, { recursive: true });
    await mkdir(two, { recursive: true });
    const id = await projectId(one);
    match(id, /^My game-[0-9a-f]{8}$/);
    equal(await projectId(one + path.sep), id);
    notEqual(await projectId(two), id, 'two folders with the same name are two projects');
    const link = path.join(dir, 'link');
    await symlink(one, link, 'junction');
    equal(await projectId(link), id, 'another way to the same folder is the same project');
    if (windows) equal(await projectId(one.toUpperCase()), id, 'Windows does not tell upper and lower case apart');
    match(await projectId(path.parse(dir).root), /^project-[0-9a-f]{8}$/, 'a whole drive has no name');
    await rejects(projectId(path.join(dir, 'nothing')), /ENOENT/);
  }),
);

test(
  'the key that proves who is answering is made once and stays',
  withFolder(async (dir) => {
    const state = path.join(dir, 'new', 'state');
    equal(await proofKey(state), null, 'looking for it makes nothing');
    equal(existsSync(state), false);
    const w = new World([]);
    const first = await Keys.open(state, w.e.db);
    const key = await proofKey(state);
    equal(key?.length, 32);
    if (!windows) equal((await stat(state)).mode & 0o777, 0o700, 'nobody else on this PC reads it');
    const second = await Keys.open(state, w.e.db);
    deepEqual(await proofKey(state), key);
    notEqual(first.owner, second.owner, 'the owner gets a new key at every start');
    match(first.owner, /^[\w-]{43}$/);
    await writeFile(path.join(state, 'proof.key'), 'half');
    equal(await proofKey(state), null);
    await Keys.open(state, w.e.db);
    equal((await proofKey(state))?.length, 32);
  }),
);

test(
  'the key of a chat is found by its full name, and no name leads out of the folder',
  withFolder(async (dir) => {
    await saveChatKey(dir, 'maple-8f2a', 'abc');
    equal(await chatKey(dir, 'maple-8f2a'), 'abc');
    equal(await chatKey(dir, 'birch-0000'), null);
    await writeFile(path.join(dir, 'secret'), 'x');
    for (const name of ['../secret', '..\\secret', 'maple', '', 'MAPLE-8f2a', 'maple-8f2a/..', 'maple-8f2a\n', 'con-8f2a:x']) {
      equal(await chatKey(dir, name), null, name);
      await rejects(saveChatKey(dir, name, 'x'), /name/, name);
    }
    equal(await readFile(path.join(dir, 'secret'), 'utf8'), 'x');
    await saveChatKey(dir, 'maple2-8f2a', 'def');
    equal(await chatKey(dir, 'maple2-8f2a'), 'def', 'names of a second round have a number');
  }),
);

// ---- keys ----

test(
  'a key opens the door for one chat only',
  withFolder(async (dir) => {
    const w = new World(['OLD']), // a chat without a key
      keys = await Keys.open(dir, w.e.db),
      code = w.e.newCode('crew', 'test', 0);
    const one = joined(w, code),
      two = joined(w, code);
    equal(keys.chat(one.key)?.id, one.id);
    equal(keys.chat(two.key)?.id, two.id);
    for (const wrong of ['', 'x', one.key.slice(1), `${one.key}0`, one.key.toUpperCase(), one.id, keys.owner]) equal(keys.chat(wrong), null, wrong);
    const hash = w.e.db.one<{ key_hash: string }>('select key_hash from chats where id = ?', one.id)!.key_hash;
    equal(keys.chat(hash), null, 'whoever reads the database cannot use what stands there');
  }),
);

test(
  'the key of a removed chat is good for nothing but to hear that',
  withFolder(async (dir) => {
    const w = new World([]),
      keys = await Keys.open(dir, w.e.db),
      chat = joined(w, w.e.newCode('crew', 'test', 0));
    w.e.removeChat(chat.id, null, 1);
    equal(keys.chat(chat.key)?.removed, 1);
    equal(w.e.next(chat.id, 2).kind, 'removed');
  }),
);

test(
  'only the key of this start is the key of the owner',
  withFolder(async (dir) => {
    const w = new World([]),
      before = await Keys.open(dir, w.e.db),
      keys = await Keys.open(dir, w.e.db),
      chat = joined(w, w.e.newCode('crew', 'test', 0));
    equal(keys.isOwner(keys.owner), true);
    for (const wrong of ['', 'x', before.owner, chat.key, keys.owner.slice(1), `${keys.owner}x`]) equal(keys.isOwner(wrong), false, wrong);
  }),
);

// ---- codes for joining ----

test('"Add a chat" shows the same line until it is about to end', () => {
  const w = new World([]),
    codes = new Codes(w.e);
  const first = codes.line('crew', 'Freebuff', 0);
  deepEqual(codes.line('crew', 'Freebuff', 10 * H), first);
  equal(first.until, 12 * H);
  notEqual(codes.line('planner', 'Freebuff', 10 * H).code, first.code, 'each role has its own');
  notEqual(codes.line('crew', 'Codex', 10 * H).code, first.code, 'and each app');
  const second = codes.line('crew', 'Freebuff', 11.5 * H);
  notEqual(second.code, first.code);
  equal(second.until, 23.5 * H);
  equal(w.e.join(first.code, '', '', 12 * H - 1).ok, true, 'the old line is good until its end');
  equal(w.e.join(second.code, '', '', 13 * H).ok, true);
  equal(codes.line('crew', 'Freebuff', 11.6 * H, true).code === second.code, false, '"New line" always makes one');
});
