// The folders and notes of the chats on one PC: what is prepared for a job, and what is collected for a command.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { mock, test } from 'node:test';
import type { Open } from '../src/shared/open.ts';
import { Place, type PlaceParts } from '../src/shared/place.ts';
import { git, put, read, withProject, type Project } from './repo.ts';

const ME = 'maple-8f2a';
const placeOf = async (p: Project, more: Partial<PlaceParts> = {}): Promise<Place> => {
  const place = new Place({
    root: p.root,
    vault: p.vault,
    store: path.join(p.base, 'place.json'),
    program: { node: process.execPath, tool: 'C:/tool.mjs' },
    ...more,
  });
  await place.open({ project: 'p-12345678', state: path.join(p.base, 'state'), port: 4711 });
  return place;
};
const work = async (p: Project, files: string[], more: Partial<Open & { kind: 'work' }> = {}): Promise<Open> => {
  const main = await p.vault.main();
  return {
    n: 1,
    kind: 'work',
    card: 'C1',
    try: 1,
    start: main,
    main,
    aside: null,
    files,
    message: 'C1: test',
    when: 1_800_000_000,
    protected: [],
    lines: [],
    ...more,
  };
};
const give = (place: Place, open: Open): Promise<void> => place.after(ME, { open });
const at = (p: Project, ...names: string[]): string => path.join(p.root, '.cardcrew', ...names);

test(
  'a card gets a folder with the short command, and an empty note file',
  withProject(async (p) => {
    const place = await placeOf(p);
    await put(at(p, 'notes'), { 'maple.md': 'from the last job\n' });
    await give(place, await work(p, ['a.txt']));
    equal(await read(at(p, 'work', 'C1-1'), 'a.txt'), 'one\ntwo\n');
    deepEqual((await readdir(at(p, 'work', 'C1-1', '.cardcrew'))).sort(), ['crew', 'crew.cmd', 'look', 'look.cmd', 'notes', 'where.json']);
    equal(await read(at(p, 'notes'), 'maple.md'), '');
    equal(await git(at(p, 'work', 'C1-1'), 'status', '--porcelain', '--untracked-files=all'), '');
    equal(await git(p.root, 'status', '--porcelain', '--untracked-files=all'), '');
  }),
);

test(
  'the same job given again, also after a new start, leaves the folder and the notes as they are',
  withProject(async (p) => {
    const open = await work(p, ['a.txt']);
    await give(await placeOf(p), open);
    await put(p.root, { '.cardcrew/work/C1-1/a.txt': 'half done\n', '.cardcrew/notes/maple.md': 'half a note\n' });
    await give(await placeOf(p), open);
    equal(await read(at(p, 'work', 'C1-1'), 'a.txt'), 'half done\n');
    equal(await read(at(p, 'notes'), 'maple.md'), 'half a note\n');
    // The next job begins with new notes.
    await give(await placeOf(p), { ...open, n: 2, card: 'C2' } as Open);
    equal(await read(at(p, 'notes'), 'maple.md'), '');
    equal(await read(at(p, 'work', 'C1-1'), 'a.txt'), 'half done\n');
  }),
);

test(
  'a hand-in takes the listed files from the folder of the card, and names the others',
  withProject(async (p) => {
    const place = await placeOf(p);
    deepEqual(await place.before('submit', ME), { text: '' });
    await give(place, await work(p, ['a.txt']));
    deepEqual((await place.before('submit', ME)).sha, null);
    await put(at(p, 'work', 'C1-1'), { 'a.txt': 'new\n', 'habits.json': '{}\n' });
    await put(at(p, 'notes'), { 'maple.md': 'dates are UTC\n' });
    const given = await place.before('submit', ME);
    deepEqual(given.job, { n: 1, kind: 'work', what: 'C1', try: 1 });
    equal(await p.file(given.sha!, 'a.txt'), 'new\n');
    deepEqual([given.text, given.left, given.trouble], ['dates are UTC\n', ['habits.json'], []]);
    // One more file was granted.
    await give(place, await work(p, ['a.txt', 'habits.json']));
    deepEqual((await place.before('giveback', ME)).left, []);
    equal((await place.before('next', ME)).sha, undefined);
  }),
);

test(
  'finished work of an earlier try counts without a new change',
  withProject(async (p) => {
    const place = await placeOf(p),
      saved = await p.commit({ 'a.txt': 'saved\n' }),
      aside = await p.commit({ 'src/x.js': 'did not fit\n' });
    await give(place, await work(p, ['a.txt'], { start: saved, aside }));
    equal((await place.before('submit', ME)).sha, saved);
    equal((await place.before('giveback', ME)).sha, null, 'but giving back saves only what is new');
    equal(await read(at(p, 'work', 'C1-1-saved'), 'src/x.js'), 'did not fit\n');
    deepEqual(await place.saved('C1', 1), { sha: null, behind: { files: [], unread: false }, skipped: [] });
    await put(at(p, 'work', 'C1-1'), { 'a.txt': 'more\n', 'other.txt': 'x\n' });
    const kept = await place.saved('C1', 1);
    equal(await p.file(kept!.sha!, 'a.txt'), 'more\n');
    deepEqual(kept!.behind.files, ['other.txt']);
    equal(await place.saved('C9', 1), null);
  }),
);

test(
  'nothing changed in the folder of the card, but in the project',
  withProject(async (p) => {
    const place = await placeOf(p);
    await give(place, await work(p, ['a.txt', 'neu é.txt', 'docs/']));
    await put(p.root, { 'a.txt': 'here\n', 'neu é.txt': 'x\n', 'docs/b.md': 'B\n', 'old.txt': 'not on the card\n' });
    const given = await place.before('submit', ME);
    deepEqual([given.sha, given.inRoot?.toSorted()], [null, ['a.txt', 'docs/b.md', 'neu é.txt']]);
    equal(await read(p.root, 'a.txt'), 'here\n');
  }),
);

test(
  'a folder that somebody has deleted is made again',
  withProject(async (p) => {
    const place = await placeOf(p);
    await give(place, await work(p, ['a.txt']));
    await rm(at(p, 'work', 'C1-1'), { recursive: true, force: true });
    deepEqual((await place.before('submit', ME)).trouble, [{ why: 'nothing' }]);
    equal(await read(at(p, 'work', 'C1-1'), 'a.txt'), 'one\ntwo\n');
  }),
);

test(
  'notes may be written in the project or in the folder of the job, and the newer ones count',
  withProject(async (p) => {
    const place = await placeOf(p);
    await give(place, await work(p, ['a.txt']));
    const inside = at(p, 'work', 'C1-1', '.cardcrew', 'notes', 'maple.md');
    await writeFile(inside, 'from inside\n');
    await utimes(at(p, 'notes', 'maple.md'), 1000, 1000);
    equal((await place.before('giveback', ME)).text, 'from inside\n');
    await writeFile(at(p, 'notes', 'maple.md'), 'from the project\n');
    await utimes(inside, 1000, 1000);
    equal((await place.before('giveback', ME)).text, 'from the project\n');
    // An empty one never hides what is written in the other.
    await writeFile(at(p, 'notes', 'maple.md'), '\n');
    equal((await place.before('giveback', ME)).text, 'from inside\n');
    deepEqual((await place.before('submit', ME)).left, []);
  }),
);

test(
  'a review gets the finished work and a form, and changed files are named',
  withProject(async (p) => {
    const place = await placeOf(p),
      sha = await p.commit({ 'a.txt': 'finished\n' });
    await give(place, { n: 1, kind: 'review', card: 'C1', try: 1, sha, form: 'Line 1, what I ran and what I saw: \n', diff: 'the whole change' });
    equal(await read(at(p, 'work', 'C1-1-review'), 'a.txt'), 'finished\n');
    equal(await read(at(p, 'work'), 'C1-1-review.diff'), 'the whole change');
    equal(await read(at(p, 'notes'), 'maple.md'), 'Line 1, what I ran and what I saw: \n');
    deepEqual(await place.before('approve', ME), {
      job: { n: 1, kind: 'review', what: 'C1', try: 1, sha },
      text: 'Line 1, what I ran and what I saw: \n',
      touched: [],
    });
    await put(at(p, 'work', 'C1-1-review'), { 'a.txt': 'touched\n', 'coverage/index.html': 'x\n' });
    deepEqual((await place.before('approve', ME)).touched, ['a.txt']);
  }),
);

test(
  'the try of a feature gets a folder of its own',
  withProject(async (p) => {
    const place = await placeOf(p),
      sha = await p.vault.main();
    await give(place, { n: 1, kind: 'test', feature: 'cli', try: 2, sha });
    equal(await read(at(p, 'work', 'cli-2-try'), 'a.txt'), 'one\ntwo\n');
    deepEqual((await place.before('changes', ME)).job, { n: 1, kind: 'test', what: 'cli', try: 2, sha });
  }),
);

test(
  'a planner gets an example once, and its file is read',
  withProject(async (p) => {
    const place = await placeOf(p),
      open: Open = { n: 1, kind: 'plan', about: 'request:1', file: '{"cards": []}\n', pictures: ['1.png', 'gone.png'] };
    await put(p.base, { 'state/pictures/1.png': 'a picture' });
    await give(place, open);
    deepEqual((await place.before('plan', ME)).plan, '{"cards": []}\n');
    equal(await read(at(p, 'pictures'), '1.png'), 'a picture');
    await put(at(p, 'notes'), { 'maple-plan.json': 'my plan' });
    await give(place, open);
    const given = await place.before('plan', ME);
    deepEqual([given.plan, given.job], ['my plan', { n: 1, kind: 'plan', what: 'request:1', try: 0 }]);
  }),
);

test(
  'what is written in the moment in which the job begins is no sign of work',
  withProject(async (p) => {
    const place = await placeOf(p),
      now = Date.now();
    await mkdir(at(p, 'work'), { recursive: true });
    const clock = mock.method(Date, 'now', () => now); // whole milliseconds, but the times of files are finer
    try {
      await give(place, await work(p, ['a.txt']));
      const write = (ms: number): Promise<void> => utimes(at(p, 'work', 'C1-1', 'a.txt'), (now + ms) / 1000, (now + ms) / 1000);
      await write(0.7);
      deepEqual(place.ages(), []);
      await write(1.7);
      equal(place.ages().length, 1);
    } finally {
      clock.mock.restore();
    }
  }),
);

test(
  'the signs of work are the files of the card, the notes of a review and the file of a plan',
  withProject(async (p) => {
    const place = await placeOf(p);
    await mkdir(at(p, 'work'), { recursive: true });
    await give(place, await work(p, ['a.txt', 'src/']));
    deepEqual(place.ages(), []);
    const ago = async (file: string, seconds: number): Promise<void> => {
      const then = Date.now() / 1000 + 100 - seconds; // later than the start of the job
      await utimes(file, then, then);
    };
    await ago(at(p, 'work', 'C1-1', 'old.txt'), 10);
    deepEqual(place.ages(), [], 'this file is not on the card');
    await ago(at(p, 'work', 'C1-1', 'src/x.js'), 60);
    const [age] = place.ages();
    deepEqual([age!.chat, age!.what, age!.try, age!.age], [ME, 'C1', 1, 0]);

    await place.after('birch-77aa', { open: { n: 1, kind: 'review', card: 'C1', try: 1, sha: await p.vault.main(), form: '' } });
    await place.after('cedar-1234', { open: { n: 1, kind: 'plan', about: 'repair', file: '{}', pictures: [] } });
    equal(place.ages().length, 1);
    await ago(at(p, 'notes', 'birch.md'), 5);
    await ago(at(p, 'notes', 'cedar-plan.json'), 5);
    deepEqual(
      place.ages().map(({ chat, what }) => [chat, what]),
      [
        [ME, 'C1'],
        ['birch-77aa', 'C1'],
        ['cedar-1234', 'repair'],
      ],
    );
    // Without a job there is nothing to look at.
    await place.after(ME, {});
    equal(place.ages().length, 3);
    await place.after(ME, { idle: true });
    equal(place.ages().length, 2);
  }),
);

test(
  'packages are installed once in a new folder, and a slow installation is named',
  withProject(async (p) => {
    let finish = (): void => {},
      times = 0;
    const setup = (): Promise<void> => (times++, new Promise((done) => (finish = done)));
    const place = await placeOf(p, { setup, patienceMs: 30 }),
      open = await work(p, ['a.txt']),
      reply = { open, text: 'JOB' };
    await place.after(ME, reply);
    ok(reply.text.startsWith('The packages of the project are still being installed in your folder.'), reply.text);
    ok(existsSync(at(p, 'work', 'C1-1', 'a.txt')));
    finish();
    await place.idle();
    const later = { open, text: 'JOB' };
    await place.after(ME, later);
    deepEqual([later.text, times], ['JOB', 1]);
  }),
);

test(
  'the folder of the project follows main',
  withProject(async (p) => {
    const place = await placeOf(p);
    equal((await place.update(await p.land({ 'a.txt': 'landed\n' }))).state, 'updated');
    equal(await read(p.root, 'a.txt'), 'landed\n');
  }),
);
