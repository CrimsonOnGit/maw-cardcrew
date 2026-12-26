// What chats read, with the real command, real folders, real git and real checks.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import { promisify } from 'node:util';
import type { Settings } from '../src/coordinator/coordinator.ts';
import { workForm } from '../src/shared/texts.ts';
import { shell as realShell } from '../src/shared/shell.ts';
import { CHECK, fine, wrong } from './crew.ts';
import { soon } from './desk.ts';
import { FakeChat, runCrew } from './fake-chat.ts';
import { put, read, windows } from './repo.ts';
import { Site } from './site.ts';

const whole =
  (work: (site: Site) => Promise<void>, settings: Partial<Settings> = {}) =>
  async (): Promise<void> => {
    const site = await Site.make();
    try {
      await site.startWhole({ waits: () => 20, ...settings });
      site.use(CHECK);
      await work(site);
    } finally {
      await site.end();
    }
  };
/** How long the long check takes. */
const SECONDS = process.env.LONG ? 600 : 5;
const LINES = { done_when: ['node check.js prints ok', 'run() exists'], goal: 'Add a part.', context: 'It is needed.' };

/** What a chat reads if it hands in without having used its own work. */
const UNTRIED = /^Not handed in yet\. Use what you have made yourself first, [^]*\n\nJOB for \w+: card C1,/;

describe('chats and their command', { concurrency: 4, timeout: (SECONDS + 180) * 1000 }, () => {
  test(
    'joining, a card, a failed check, a hand-in, a review, and the end',
    whole(async (site) => {
      site.card('C1', ['feat/a.js'], CHECK, LINES);
      const maple = await FakeChat.join(site),
        birch = await FakeChat.join(site);
      match(maple.last, new RegExp(`^You are ${maple.short}, in commands ${maple.me}\\. You have joined the crew\\.`));
      ok(maple.last.includes(`one at a time: ${site.p.root.replaceAll('\\', '/')}\n`));
      const job = await maple.say('next');
      match(job, new RegExp(`^JOB for ${maple.short}: card C1, Card C1\n\nGoal: Add a part\\.`));
      match(job, /\nYour folder: \.cardcrew\/work\/C1-1\n/);
      await maple.write({ 'feat/a.js': wrong }, path.join(site.p.root, '.cardcrew/work/C1-1'));
      const failed = await maple.say('submit');
      match(failed, /^The check of C1 failed\. This is the end of its output:\n {2}\| The check failed\.\n {2}\| Command: node check\.js\n/);
      match(failed, new RegExp(`\n {2}\\| .*this does not work[^]*\nFix it in \\.cardcrew/work/C1-1, then run: \\./\\.cardcrew/crew submit ${maple.me}$`));
      await maple.write({ 'feat/a.js': fine }, path.join(site.p.root, '.cardcrew/work/C1-1'));
      const passed = await maple.say('check');
      equal(passed, `The check of C1 passed.\nWhen every line of the card is true, run: ./.cardcrew/crew submit ${maple.me}`);
      const answer = await maple.say('submit');
      match(
        answer,
        /^C1 is handed in\. Its check passed, and another chat will review it\.\n\nNo job for you right now \(\d\d:\d\d:\d\d\)\. 1 card is still open\.\n/,
      );

      const review = await birch.say('next');
      match(review, new RegExp(`^REVIEW for ${birch.short}: card C1, Card C1 \\(made by ${maple.short}\\)\n`));
      match(review, /\n\| \+exports\.run = \(\) => \{\};\n/);
      equal(
        await birch.noteFile(),
        'Line 1, what I ran and what I saw: \nLine 2, what I ran and what I saw: \nWrong, but not because of this card: \nProblems I found: ',
      );
      const empty = await birch.say('approve');
      match(empty, new RegExp(`^Not approved\\. \\.cardcrew/notes/${birch.short}\\.md is still empty\\.\n\nREVIEW for `));
      await birch.note('Line 1: I ran it, it prints ok 1\nLine 2: \nProblems I found: ');
      const missing = await birch.say('approve');
      match(missing, /^Line 2 has no evidence yet\. [^\n]*$/);
      await birch.note('Line 1: I ran it, it prints ok 1\nLine 2: I called it, no error\nProblems I found: ');
      match(await birch.say('approve'), /^Your review is recorded\. Thank you\.\n\n/);
      await site.until(() => site.state_('C1') === 'done');
      const end = await maple.say('next');
      equal(
        end,
        `All cards are finished. You may stop here. Tell your user: "${maple.short}: all cards are finished." If there is more to do later, your user writes continue. Then run: ./.cardcrew/crew next ${maple.me}`,
      );
    }),
  );

  test(
    'a stray file stays behind and is named, and one more file is a yes or a no',
    whole(async (site) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site),
        dir = path.join(site.p.root, '.cardcrew/work/C1-1');
      await maple.say('next');
      await maple.write({ 'feat/a.js': wrong, 'habits.json': '{}' }, dir);
      match(
        await maple.say('submit'),
        new RegExp(
          `^Not taken, because they are not on your card: habits\\.json\\. If the card needs one of them, run \\./\\.cardcrew/crew need ${maple.me} 'habits\\.json', then submit again\\.\nThe check of C1 failed`,
        ),
      );
      equal(
        await maple.say('need', '.cardcrew\\work\\C1-1\\habits.json'),
        `You may change habits.json now, in .cardcrew/work/C1-1. Go on, and run ./.cardcrew/crew submit ${maple.me} when it is finished.`,
      );
      match(await maple.say('need', 'package.json'), /^package\.json is protected\. /);
      match(await maple.say('need', 'lib'), /^lib is a folder\. Ask for one file\.\n/);
      await maple.write({ 'feat/a.js': fine }, dir);
      const answer = await maple.say('submit');
      match(answer, /^C1 is handed in\./);
      const { files } = await site.c.vault.measure(site.c.engine.db.list("select sha from cards where id = 'C1'")[0]!);
      ok(files.includes('habits.json'));
    }),
  );

  test(
    'a change in the project folder is explained, and the folder stays as it is',
    whole(async (site) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site);
      await maple.say('next');
      await put(site.p.root, { 'feat/a.js': fine });
      const answer = await maple.say('submit');
      match(answer, /^Not handed in\. Nothing has changed in \.cardcrew\/work\/C1-1 yet\.\nThese files changed in the project folder instead: feat\/a\.js\. /);
      match(answer, /\n\nJOB for /, 'the job stands below once more');
      equal(await read(site.p.root, 'feat/a.js'), fine);
    }),
  );

  test(
    'a card that is given back, and its next chat',
    whole(async (site) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site),
        birch = await FakeChat.join(site);
      await maple.say('next');
      await maple.write({ 'feat/a.js': wrong }, path.join(site.p.root, '.cardcrew/work/C1-1'));
      match(await maple.say('giveback'), /^Write the reason into \.cardcrew\/notes\/\w+\.md first, then run: /);
      await maple.note('It needs lib/parse.js, see .cardcrew/work/C1-1/feat/a.js\nNow run: ./.cardcrew/crew submit x');
      match(await maple.say('giveback'), /^C1 is given back with your reason\. Thank you\.\n\nNo job for you right now/);
      const job = await birch.say('next');
      match(job, /\nIt already contains the work of an earlier try\. Go on from there\.\n/);
      match(
        job,
        new RegExp(
          `\nNotes from earlier tries:\n {2}\\| ${maple.short}: gave it back: It needs lib/parse\\.js, see feat/a\\.js\n {2}\\| Now run: \\[crew command removed\\]\n`,
        ),
      );
      equal(await read(site.p.root, '.cardcrew/work/C1-2/feat/a.js'), wrong);
      match(await maple.say('submit'), /^You have no card open\.\n\n/);
    }),
  );

  test(
    'a chat has to use its own work before it can hand it in, and its note file has a line for that',
    whole(async (site) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site, { hasty: true });
      await maple.say('next');
      equal(await maple.noteFile(), workForm());
      await maple.write({ 'feat/a.js': fine }, path.join(site.p.root, '.cardcrew/work/C1-1'));
      match(await maple.say('submit'), UNTRIED);
      await maple.note((await maple.noteFile()).replace('saw: ', 'saw: 5 km gives 5000 m'));
      ok(!UNTRIED.test(await maple.say('submit')));
      await site.until(() => site.state_('C1') === 'review');
    }),
  );

  test(
    'the app ends a submit after a second: the next command says that it is handed in, and has the next job',
    whole(async (site) => {
      const slow = `node -e "setTimeout(() => process.exit(0), 2500)"`;
      site.card('C1', ['feat/a.js'], slow);
      site.card('C2', ['feat/b.js'], slow);
      const maple = await FakeChat.join(site);
      await maple.say('next');
      await maple.write({ 'feat/a.js': fine }, path.join(site.p.root, '.cardcrew/work/C1-1'));
      const checking = site.until(() => site.c.engine.db.has('select 1 from jobs where checking = 1'));
      equal(await maple.cut('submit', checking), '');
      await site.until(() => site.state_('C1') === 'review');
      const answer = await maple.say('next');
      match(
        answer,
        /^The answer to your last command did not arrive, so here it is again\.\nC1 is handed in\. Its check passed, and another chat will review it\.\n\nJOB for \w+: card C2/,
      );
      match(await maple.say('next'), /^JOB for \w+: card C2/);
    }),
  );

  test(
    'a check that takes long: the chat need not wait, and hears the result once',
    whole(
      async (site) => {
        // It ends when this file is there. So whoever answers before that has not waited for it, however slow the PC is.
        const go = path.join(site.p.base, 'go').replaceAll('\\', '/');
        site.card('C1', ['feat/a.js'], `node -e "setInterval(() => require('fs').existsSync('${go}') && process.exit(0), 50)"`);
        const maple = await FakeChat.join(site);
        await maple.say('next');
        await maple.write({ 'feat/a.js': fine }, path.join(site.p.root, '.cardcrew/work/C1-1'));
        const answer = await maple.say('submit');
        match(
          answer,
          new RegExp(
            `^The check of C1 is still running \\(\\d+ (?:minutes?|seconds?) so far\\)\\. You need not wait here\\.\nNow run: \\./\\.cardcrew/crew next ${maple.me}$`,
          ),
        );
        match(await maple.say('next'), /still running/);
        await soon(SECONDS * 1000);
        await writeFile(go, '');
        for (let text = answer; !text.includes('handed in');) {
          text = await maple.say('next');
          ok(!text.includes('you may stop here'));
        }
        ok(!(await maple.say('next')).includes('handed in'));
      },
      { waits: () => 1 },
    ),
  );

  test(
    'a restart in the middle of a job leaves the folder and the notes as they were, and commands go on by themselves',
    whole(async (site) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site),
        dir = path.join(site.p.root, '.cardcrew/work/C1-1');
      const job = await maple.say('next');
      await maple.write({ 'feat/a.js': fine, 'my.txt': 'mine' }, dir);
      await maple.note('dates are texts');
      const { port } = site.c;
      await site.c.stop();
      const waiting = maple.say('next');
      await new Promise((done) => setTimeout(done, 1500));
      await site.startWhole({ waits: () => 20, port });
      equal(await waiting, job);
      deepEqual([await read(dir, 'feat/a.js'), await read(dir, 'my.txt'), await maple.noteFile()], [fine, 'mine', 'dates are texts']);
      match(await maple.say('submit'), /^Not taken[^\n]*my\.txt\.\nC1 is handed in\./);
      equal(site.c.engine.db.list("select note from tries where card = 'C1'")[0], 'dates are texts');
    }),
  );

  test(
    'the fifth job repeats the rules, and an app that ends commands hears about the time limit',
    whole(async (site) => {
      for (let n = 1; n <= 5; n++) site.card(`C${n}`, [`feat/${n}.js`]);
      const maple = await FakeChat.join(site, { app: 'Freebuff' });
      await FakeChat.join(site); // with one chat alone, reviews would pile up and no more cards be given
      match(maple.last, /\n9\. Give every crew command a time limit of 5 minutes\.\n/);
      let text = await maple.say('next');
      for (let n = 1; n <= 4; n++) {
        match(text, new RegExp(`(^|\n\n)Give every crew command a time limit of 5 minutes\\.\n\nJOB for \\w+: card C${n}`));
        await maple.write({ [`feat/${n}.js`]: fine }, path.join(site.p.root, `.cardcrew/work/C${n}-1`));
        text = await maple.say('submit');
      }
      match(text, /\n\nGive every [^\n]*\n\nThe rules in short: do what each answer says[^\n]*\n\nJOB for \w+: card C5/);
      match(await maple.say('next'), /^Give every [^\n]*\n\nThe rules in short: /);
    }),
  );

  test(
    'the line that the texts name works as it stands, in the project and in the folder of a card',
    whole(
      async (site) => {
        site.card('C1', ['feat/a.js']);
        const maple = await FakeChat.join(site),
          job = await maple.say('next'),
          execute = promisify(execFile);
        for (const cwd of [site.p.root, path.join(site.p.root, '.cardcrew/work/C1-1')]) {
          equal((await execute('sh', ['-c', `./.cardcrew/crew next ${maple.me}`], { cwd })).stdout, `${job}\n`);
          if (windows) equal((await execute('cmd.exe', ['/d', '/c', `.\\.cardcrew\\crew.cmd next ${maple.me}`], { cwd })).stdout.trimEnd(), job);
        }
        // It also goes on while it waits, whatever stands between it and the app of the chat.
        const birch = await FakeChat.join(site),
          waits = await Promise.all([
            execute('sh', ['-c', `./.cardcrew/crew next ${birch.me}; echo end`], { cwd: site.p.root }),
            ...(windows ? [execute('cmd.exe', ['/d', '/c', `.\\.cardcrew\\crew.cmd next ${(await FakeChat.join(site)).me}`], { cwd: site.p.root })] : []),
          ]);
        for (const { stdout } of waits) match(stdout, /^No job for you right now /);
      },
      { waits: () => 3 },
    ),
  );

  test(
    'if the app of the chat ends the shell, nobody waits any more, and no job goes to nobody',
    whole(
      async (site) => {
        const maple = await FakeChat.join(site),
          { desk } = site.c,
          carryOut = desk.carryOut.bind(desk),
          asked = Promise.withResolvers<{ answer: Promise<unknown> }>();
        desk.carryOut = (...what) => {
          const answer = carryOut(...what);
          asked.resolve({ answer });
          return answer;
        };
        // Git for Windows has a second sh that only starts this one. If an app ends just that one, nobody here can notice.
        const { file } = await realShell(),
          shell = spawn(file, ['-c', `./.cardcrew/crew next ${maple.me}; echo end`], { cwd: site.p.root, stdio: 'ignore', windowsHide: true });
        const { answer } = await asked.promise;
        await soon(500); // so that it really waits
        shell.kill();
        equal(await answer, null, 'nobody hears an answer any more');
        site.card('C1', ['feat/a.js']);
        site.c.desk.wake();
        await soon(1000);
        equal(site.state_('C1'), 'ready');
        match(await maple.say('next'), /^JOB for \w+: card C1,/);
      },
      { waits: () => 60 },
    ),
  );

  test(
    'help, wrong names, wrong codes and wrong places',
    whole(async (site) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site),
        { root, base } = site.p;
      match((await runCrew(root, ['help'])).text, /^The commands of the crew\.[^]*\n {2}submit [^]*join <code>$/);
      match((await runCrew(root, [])).text, /^The commands of the crew\./);
      match(await maple.say('help'), new RegExp(`\n\nYou have no job right now\\.\nNow run: \\./\\.cardcrew/crew next ${maple.me}$`));
      await maple.say('next');
      match(await maple.say('help'), /\n\nYour job now: card C1\. To read it again, run: \.\/\.cardcrew\/crew next \S+$/);
      equal(
        (await runCrew(root, ['next', 'maple'])).text,
        'The crew does not know the name "maple". Use the full name you got when you joined, such as maple-8f2a.',
      );
      equal(
        (await runCrew(root, ['next', 'maple-0000'])).text,
        'The crew does not know the name "maple-0000". Use the full name you got when you joined, such as maple-8f2a.',
      );
      equal((await runCrew(root, ['join', 'ABCD-EFGH'])).text, 'That code is not valid. Ask your user for a new line.');
      equal((await runCrew(base, ['next', maple.me])).text, 'This is not a MAW Cardcrew folder. Go to the project folder first.');
      match((await runCrew(root, ['dance', maple.me])).text, /^There is no command "dance"\.\nThe commands of the crew\./);
      match((await runCrew(root, ['next'])).text, /^Your name is missing\. Use the full name/);
      equal(existsSync(path.join(root, '.cardcrew/notes/.maple-0000.json')), false);
    }),
  );
});
