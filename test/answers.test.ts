// The short answers: what became of a command, what a chat hears later, and what it is told while there is no job.
import { equal, match } from 'node:assert/strict';
import { test } from 'node:test';
import type { Said } from '../src/coordinator/desk.ts';
import type { Told } from '../src/coordinator/rows.ts';
import { again, afterCommand, later, type Around } from '../src/coordinator/texts/answers.ts';
import { others } from '../src/coordinator/texts/common.ts';
import { waiting, type Rest } from '../src/coordinator/texts/waiting.ts';

const ME = 'maple-8f2a',
  NOTE = '.cardcrew/notes/maple.md',
  crew = (command: string): string => `./.cardcrew/crew ${command} maple-8f2a`;
const around: Around = { me: ME, others: others([], ''), clicks: () => 'packages' };
const after = (command: string, more: Partial<Said>): string => afterCommand({ command, about: 'C09', try: 1, result: { ok: true }, ...more }, around);
const slip = (command: string, code: any, more: Said['more'] = {}, about = 'C09'): string => after(command, { about, result: { ok: false, code }, more });
const told = (what: Told['what'], text?: string): string => later({ what, card: 'C09', try: 1, ...(text === undefined ? {} : { text }) }, around);

test('what a chat hears about a hand-in, once', () => {
  equal(told('in'), 'C09 is handed in. Its check passed, and another chat will review it.');
  equal(told('click'), 'C09 is handed in. It installs new packages, so your user looks at it first.');
  equal(
    later({ what: 'click', card: 'C09', try: 1 }, { ...around, clicks: () => 'protected' }),
    'C09 is handed in. It changes a protected file, so your user looks at it first.',
  );
  equal(
    told('failed', 'The check failed.\nCommand: npm test\nboom'),
    `The check of C09 failed. This is the end of its output:\n  | The check failed.\n  | Command: npm test\n  | boom\nFix it in .cardcrew/work/C09-1, then run: ${crew('submit')}`,
  );
  equal(told('passed'), `The check of C09 passed.\nWhen every line of the card is true, run: ${crew('submit')}`);
  equal(told('over', 'boom'), 'The check of C09 failed for the fifth time, so this try ends. Your work is saved for the next chat.');
  equal(told('late'), 'C09 went back to the others. Your work is saved, and the next chat can use it.');
  equal(told('again'), `The crew was restarted during your check. Hand in again: ${crew('submit')}`);
  equal(told('again', 'check'), `The crew was restarted during your check. Run it again: ${crew('check')}`);
  equal(told('answered'), 'Your user has answered meanwhile. Thank you.');
  equal(told('fine'), 'The project works again, so no repair is needed. Thank you.');
});

test('a lost answer', () => {
  equal(again(undefined), 'The answer to your last command did not arrive, so here it is again.');
  equal(again('giveback'), 'The answer to your last command did not arrive, so here it is again. Your command giveback was not carried out.');
});

test('files that stay behind are named', () => {
  equal(
    after('submit', { more: { left: ['habits.json'] } }),
    "Not taken, because they are not on your card: habits.json. If the card needs one of them, run ./.cardcrew/crew need maple-8f2a 'habits.json', then submit again.",
  );
  equal(after('submit', { more: { ignored: ['docs/run.log', 'docs/x/'] } }), 'Not taken, because git ignores them: docs/run.log, docs/x/.');
  // A name that means something in a shell stands in no command.
  equal(
    after('submit', { more: { left: ["it's.js", 'a&b.js'] } }),
    "Not taken, because they are not on your card: it's.js, a&b.js. If the card needs one of them, give it a name of plain letters first.",
  );
  match(after('submit', { more: { left: ["it's.js", 'b.js'] } }), /need maple-8f2a 'b\.js', then/);
  const many = Array.from({ length: 40 }, (_, n) => `cache/${n}`);
  match(after('submit', { more: { left: many } }), /cache\/9 and 30 more\. If/);
  equal(after('submit', {}), '');
});

test('a hand-in that is not taken says why, and how to go on', () => {
  const end = `After that, run: ${crew('submit')}. If that is not possible, write the reason into ${NOTE} and run ${crew('giveback')}.`;
  const trouble = (...entries: NonNullable<NonNullable<Said['more']>['trouble']>): string => slip('submit', 'TROUBLE', { trouble: entries });
  equal(
    trouble({ why: 'key', path: 'config.js', line: 12 }),
    `Not handed in. Line 12 of config.js looks like a key. Take it out and read it from a setting.\n${end}`,
  );
  const first = (text: string): string => text.split('\n')[0]!;
  equal(first(trouble({ why: 'size', path: 'data/video.mp4' })), 'Not handed in. data/video.mp4 is larger than 50 MB.');
  equal(first(trouble({ why: 'link', path: 'lib/old.js' })), 'Not handed in. lib/old.js is a link. Put a normal file in its place.');
  equal(first(trouble({ why: 'project', path: 'lib/tool' })), 'Not handed in. lib/tool is a git project of its own. Remove it.');
  equal(first(trouble({ why: 'name', path: 'lib/aux.js' })), 'Not handed in. Windows cannot store the name lib/aux.js. Use another name.');
  equal(
    first(trouble({ why: 'case', path: 'docs/A.md', twin: 'docs/a.md' })),
    'Not handed in. docs/A.md and docs/a.md differ only in upper and lower case. Use another name.',
  );
  equal(first(trouble({ why: 'not on the card', path: 'a.txt' })), 'Not handed in. a.txt is not on your card, so it has to stay. Put it back.');
  equal(
    trouble({ why: 'link', path: 'a' }, { why: 'size', path: 'b' }).split('\n').slice(0, 2).join('\n'),
    'Not handed in. a is a link. Put a normal file in its place.\nb is larger than 50 MB.',
  );
  equal(
    slip('submit', 'UNREADABLE', { words: 'error: open("a.txt"): Permission denied' }),
    `Not handed in, because a file could not be read:\n  | error: open("a.txt"): Permission denied\nStop the programs that you started in .cardcrew/work/C09-1.\n${end}`,
  );
  match(slip('check', 'TROUBLE', { trouble: [{ why: 'size', path: 'b' }] }), new RegExp(`^Not checked\\. b is .*\\nAfter that, run: ${crew('check')}\\.`));
});

test('nothing has changed', () => {
  const end = `When it is done, run: ${crew('submit')}`;
  equal(slip('submit', 'NOTHING'), `Not handed in. Nothing has changed in .cardcrew/work/C09-1 yet.\n${end}`);
  equal(
    slip('submit', 'NOTHING', { inRoot: ['dates.js'] }),
    `Not handed in. Nothing has changed in .cardcrew/work/C09-1 yet.\nThese files changed in the project folder instead: dates.js. Make your change in .cardcrew/work/C09-1. Leave the project folder alone, because your user may be working there.\n${end}`,
  );
});

test('one more file: yes or no', () => {
  const no = `If you can finish without it, go on. If not, write the reason into ${NOTE} and run ${crew('giveback')}`,
    need = (code: any, file = 'lib/a.js'): string => slip('need', code, {}, file).replace(`\n${no}`, ' +');
  const yes = (note?: string): string => after('need', { about: 'lib/a.js', result: { ok: true, ...(note ? { note } : {}) }, more: { card: 'C09' } });
  equal(yes(), `You may change lib/a.js now, in .cardcrew/work/C09-1. Go on, and run ${crew('submit')} when it is finished.`);
  equal(
    yes('already yours'),
    `lib/a.js is on your card already. You may change it in .cardcrew/work/C09-1. Go on, and run ${crew('submit')} when it is finished.`,
  );
  equal(need('BUSY'), 'Another card needs lib/a.js right now. +');
  equal(need('PROTECTED', 'package.json'), 'package.json is protected. Only a card that names it may change it. +');
  equal(need('NOT_A_FILE', 'src/'), 'src is a folder. Ask for one file. +');
  equal(need('NOT_A_FILE', 'aux.js'), 'Windows cannot store the name aux.js. Use another name. +');
  equal(need('NOT_A_FILE', '../x'), '../x lies outside of the project. Ask for a file of the project. +');
  equal(need('TOO_MANY'), 'This card has already got three more files. +');
  equal(need('NOT_A_FILE', ''), `Say which file: ./.cardcrew/crew need ${ME} path/of/the/file`);
});

test('verdicts, and what is missing in them', () => {
  const review = { kind: 'review' as const };
  equal(after('approve', { more: review }), 'Your review is recorded. Thank you.');
  equal(slip('changes', 'STALE', review), 'Another chat has reviewed C09 meanwhile.');
  equal(
    slip('approve', 'EVIDENCE', { ...review, missing: [2] }),
    `Line 2 has no evidence yet. Write into ${NOTE} what you ran and what you saw, then run the same command again: ${crew('approve')}`,
  );
  match(slip('approve', 'EVIDENCE', { ...review, missing: [1, 3] }), /^Line 1 and line 3 have no evidence yet\. /);
  equal(slip('approve', 'EMPTY', review), `Not approved. ${NOTE} is still empty.`);
  match(
    slip('changes', 'NO_PROBLEM', review),
    /^Write the problem after "Problems I found:" in \.cardcrew\/notes\/maple\.md: which line is not true, what you ran, and what you saw\.\nThen run: /,
  );
  equal(
    slip('approve', 'TOUCHED', { ...review, touched: ['lib/a.js'] }),
    `You changed lib/a.js in the review folder. Such changes are thrown away. If the card needs them, write that down and run ${crew('changes')}. If not, run ${crew('approve')} again.`,
  );
});

test('the try of a feature', () => {
  const tried = { kind: 'test' as const };
  equal(after('approve', { more: tried }), 'Thank you. Your user sees what you tried.');
  equal(after('changes', { more: tried }), 'Thank you. The planner looks for the cause.');
  equal(after('changes', { more: { ...tried, toOwner: true } }), 'Thank you. Your user sees what you found.');
  equal(slip('approve', 'STALE', tried), 'Your user has answered meanwhile. Thank you.');
  match(
    slip('approve', 'EVIDENCE', { ...tried, missing: [2] }),
    /^Step 2 has no line yet\. Write into \.cardcrew\/notes\/maple\.md what you did and what you saw, or NOT TRIED: why\. Then run the same command again: /,
  );
  match(slip('changes', 'NO_PROBLEM', tried), /^Write into \.cardcrew\/notes\/maple\.md first what you did, what you expected and what happened\.\nThen run: /);
});

test('giving back', () => {
  equal(after('giveback', { more: { kind: 'work' } }), 'C09 is given back with your reason. Thank you.');
  equal(after('giveback', { about: 'repair', more: { kind: 'plan' } }), 'Your user will see your reason.');
  equal(slip('giveback', 'NO_REASON', { kind: 'work' }), `Write the reason into ${NOTE} first, then run: ${crew('giveback')}`);
  equal(slip('giveback', 'STALE', { kind: 'work' }), 'C09 went back to the others. Your work is saved, and the next chat can use it.');
});

test('a plan that is sent', () => {
  const plan = { kind: 'plan' as const, cards: 12, side: 5 };
  equal(after('plan', { more: plan }), 'The plan is with your user: 12 cards, 5 can run side by side.');
  equal(after('plan', { more: { ...plan, cards: 1, side: 1 } }), 'The plan is with your user: 1 card.');
  equal(
    after('plan', { result: { ok: true, note: 'counts' }, more: plan }),
    'Your user is away, so the plan counts already: 12 cards, 5 can run side by side.',
  );
  equal(after('plan', { result: { ok: true, note: 'note' }, more: plan }), 'Your user will see what you wrote. Thank you.');
  match(slip('plan', 'PROBLEMS', { problems: ['C01: no goal.'] }), /^The plan is not ready yet:\n {2}1\. C01: no goal\.\nChange /);
  match(slip('plan', 'WARNINGS', { problems: ['Is it big?'] }), /^Not sent yet\. Look at these once more:\n {2}1\. Is it big\?\n/);
  equal(slip('plan', 'STALE', { kind: 'plan' }), 'Your planning job has changed meanwhile, so this plan does not count.');
});

test('without a job there is nothing to hand in, and a card can go without a check', () => {
  equal(slip('submit', 'NOT_OPEN'), 'You have no card open.');
  equal(slip('approve', 'NOT_OPEN'), 'You have no review open.');
  equal(slip('plan', 'NOT_OPEN'), 'You have no plan job open.');
  equal(slip('giveback', 'NOT_OPEN'), 'You have no job open.');
  equal(
    slip('check', 'NO_COMMAND'),
    `This card has no command that checks it. Read your work against every "done when" line.\nWhen it is finished, run: ${crew('submit')}`,
  );
  equal(slip('submit', 'STALE'), 'C09 went back to the others. Your work is saved, and the next chat can use it.');
});

const rest = (more: Partial<Rest>): string => waiting(ME, { kind: 'wait', why: 'cards', clock: '12:41:08', open: 3, planner: false, ...more } as Rest);
const SAME = `Now run the same command again, at once. It waits by itself: ${crew('next')}`,
  STAY = 'The project is not finished, so do not stop and do not write to your user. Waiting is your job now, however often you read this.';
test('waiting', () => {
  equal(rest({}), `No job for you right now (12:41:08). 3 cards are still open.\n${STAY}\n${SAME}`);
  match(rest({ open: 1 }), /\. 1 card is still open\.\n/);
  match(rest({ open: 0 }), /^No job for you right now \(12:41:08\)\. Another chat is trying what was built\.\n/);
  match(rest({ why: 'plan' }), /^No job for you right now \(12:41:08\)\. Your user is reading the next plan\.\n/);
  match(rest({ why: 'trying' }), /\. Your user is trying what was built, and may find something to repair\.\n/);
  match(rest({ why: 'start' }), /\. Your user has not written the first goal yet\.\n/);
  equal(rest({ why: 'paused' }), `Your user has paused the crew (12:41:08).\n${SAME}`);
  equal(rest({ planWaits: true, planner: true }), `Your user has the plan on the MAW Cardcrew page and is reading it (12:41:08).\n${SAME}`);
  match(rest({ limit: true }), /^Give every crew command a time limit of 5 minutes\.\n\nNo job/);
});
test('the ways to stop, each with the way back', () => {
  const back = `When your user writes continue, run: ${crew('next')}`;
  equal(
    rest({ kind: 'park', why: 'idle' }),
    `There has been nothing to do for a while, so you may stop here. Tell your user: "maple is parked. Write continue when the MAW Cardcrew page asks for me." ${back}`,
  );
  equal(
    rest({ kind: 'park', why: 'no work' }),
    `Three jobs in a row went back without any result from you, so stop here. Tell your user: "maple does not get anywhere. Please check whether this chat may run commands and change files." ${back}`,
  );
  equal(
    rest({ kind: 'done' }),
    `All cards are finished. You may stop here. Tell your user: "maple: all cards are finished." If there is more to do later, your user writes continue. Then run: ${crew('next')}`,
  );
  equal(rest({ kind: 'removed' }), 'Your user has removed you from this crew. Stop here.');
});
test('a check that still runs', () => {
  equal(
    waiting(ME, { kind: 'checking', card: 'C09', seconds: 40 }),
    `The check of C09 is still running (40 seconds so far). You need not wait here.\nNow run: ${crew('next')}`,
  );
  match(waiting(ME, { kind: 'checking', card: 'C09', seconds: 1 }), /\(1 second so far\)/);
});
