// The words of a planning job.
import { equal, match, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { others } from '../src/coordinator/texts/common.ts';
import { CUT } from '../src/coordinator/texts/how-to-cut.ts';
import { planText, questioned, refused, type PlanAbout, type PlanScene } from '../src/coordinator/texts/plans.ts';

const words = (text: string): number => text.split(/\s+/).filter(Boolean).length;
const b = others([], '');
const ME = 'cedar-1234';
const bare: PlanScene = {
  project: 'C:/Users/Max/My Project',
  check: 'node --test',
  writes: "Your user's PC writes 1.234,50 and 25/12/2026 and separates lists with ;",
  away: false,
  again: false,
  answer: '',
  ideas: [],
  finished: [],
  open: [],
  long: [],
  ids: [],
  modules: [],
  elsewhere: [],
  builders: 0,
};
const full: PlanScene = {
  ...bare,
  finished: [{ id: 'list', title: 'Habit list', run: 'node cli.js list', expect: 'Read - streak: 2' }],
  open: [{ id: 'C04', title: 'CSV export', state: 'a chat is working on it', change: ['commands/export.js', 'test/export.test.js'] }],
  long: ['src/main.ts (2185 lines)'],
  ids: ['C01', 'C04'],
};
const goal: PlanAbout = { kind: 'goal', goal: 'A converter.\nFor units.', prototype: true, pictures: [] };
const stage: PlanAbout = {
  kind: 'stage',
  first: true,
  tried: true,
  goal: 'A converter.',
  stage: 'Weekly statistics',
  wish: '',
  later: ['Sharing', 'Print'],
  notes: [],
};
const all: PlanAbout[] = [
  goal,
  stage,
  { kind: 'feature', id: 'export', title: 'CSV export', by: '', text: 'It opens in one column', pictures: [] },
  { kind: 'report', text: 'What happens: it hangs', pictures: [] },
  { kind: 'repair', output: 'Error: boom' },
  { kind: 'card', card: { id: 'C07', feature: 'cli', title: 'x' }, why: [{ who: 'cedar', text: 'needs lib/parse.js' }] },
];

test('a goal: a prototype first, unless the owner wants none', () => {
  const text = planText(ME, goal, bare, b);
  ok(
    text.startsWith(
      'PLAN JOB for cedar. You are the planner. Turn a goal into cards for several chats at once.\n\nThe goal, from your user:\n  | A converter.\n  | For units.\n\nRead the project in C:/Users/Max/My Project first. Do not change it.\n\nIf the whole goal fits into about 8 cards, plan all of it.',
    ),
  );
  match(text, /\nWrite the plan into \.cardcrew\/notes\/cedar-plan\.json\. It already holds an example of the format\. Replace it\.\n/);
  match(text, /\n\nThe project's check is: node --test\. It runs before every card is added to the project\.\n/);
  match(text, /\nYour user's PC writes 1\.234,50 and 25\/12\/2026 and separates lists with ;\n/);
  ok(text.includes(CUT));
  ok(text.endsWith('\n\nSend it: ./.cardcrew/crew plan cedar-1234'));
  match(
    planText(ME, { ...goal, prototype: false }, bare, b),
    /\nYour user wants no prototype\. Plan the whole goal, at most about 40 cards\. If it is bigger, /,
  );
});

test('the planner knows how many chats can build, and is told to make few big cards', () => {
  match(planText(ME, goal, { ...bare, builders: 4 }, b), /\n\n4 chats can build at the same time\. /);
  match(planText(ME, goal, { ...bare, builders: 1 }, b), /\n\nThe crew is not complete yet, so plan for 4 chats that build at the same time\. /);
  ok(!/chats can build/.test(planText(ME, goal, bare, b).split('How to cut the work')[0]!));
  match(CUT, /A chat writes 200 lines with their tests in about 4 minutes/);
  match(CUT, /one card builds one visible thing completely: what it does, how it looks, how one gets it, and its place in the running product/);
  match(CUT, /an empty file for each of them/);
});

test('pictures of a goal, and what reviewers have seen elsewhere', () => {
  const text = planText(ME, { ...goal, pictures: ['a.png'] }, { ...bare, elsewhere: [{ card: 'C02', who: 'maple', text: 'The clock is wrong.' }] }, b);
  match(text, /\n {2}\| For units\.\nPictures: \.cardcrew\/pictures\/a\.png\n/);
  match(
    text,
    /\n\nReviewers saw this, and it belonged to no card of theirs\. If it is still wrong, let a card repair it\.\n {2}\| C02 \(maple\): The clock is wrong\.\n/,
  );
});

test('the rules for cards name what a feature needs to be tried', () => {
  match(CUT, /^How to cut the work\n1\. Cut by meaning\./);
  ok(
    CUT.includes(
      '"try" has "say" (one sentence), "open" (the page or file to look at), "run" (the command it needs, if any) and 2 to 6 plain "steps": what your user does and sees.',
    ),
  );
  equal(CUT.match(/^\d+\. /gm)!.length, 17);
});

test('every planning job ends with its command, names the file, and stays short', () => {
  for (const about of all) {
    const text = planText(ME, about, bare, b);
    ok(text.startsWith('PLAN JOB for cedar. '), about.kind);
    ok(text.endsWith('\n\nSend it: ./.cardcrew/crew plan cedar-1234'), about.kind);
    ok(text.includes('.cardcrew/notes/cedar-plan.json'), about.kind);
    ok(text.includes('C:/Users/Max/My Project'), about.kind);
    ok(text.includes("Your user's PC writes 1.234,50"), about.kind);
    const said = text.split('\n').filter((line) => !/^ *\|/.test(line));
    ok(words(said.join('\n')) < 950, `${about.kind}: ${words(said.join('\n'))} words`);
    ok(!/\n\n\n|undefined/.test(text), about.kind);
  }
});

test('what is there already: finished features, open cards, long files and numbers in use', () => {
  const text = planText(ME, goal, full, b);
  match(text, /Finished features\. Their proofs run again before every merge:\n {2}list \(Habit list\): node cli\.js list\n {4}must show: Read - streak: 2\n/);
  match(text, /Cards that are not finished:\n {2}C04 CSV export: a chat is working on it, changes commands\/export\.js, test\/export\.test\.js\n/);
  match(text, /\n\nLong files: src\/main\.ts \(2185 lines\)\nCard numbers in use: C01, C04\. Write only new cards, with new numbers\.\n/);
  match(planText(ME, goal, { ...bare, check: '' }, b), /\nThis project has no check yet\. Add "check" to your plan: one command/);
});

test('an answer of the owner, ideas, and an owner who is away', () => {
  const text = planText(ME, goal, { ...bare, again: true, answer: 'Smaller, please.', away: true, ideas: [{ id: 3, text: 'dark colours' }] }, b);
  match(text, /\n\nYour user read your last plan and answers:\n {2}\| Smaller, please\.\nYour last plan is still in the file\.\n/);
  ok(!text.includes('holds an example'));
  match(text, /Your user is away, and your plan counts without a yes\. Plan only what your user asked for\./);
  match(text, /Your user wrote down these ideas\. Answer each one under "ideas": .*fits this plan\.\n {2}\| 3: dark colours\n/);
  const changed = planText(ME, goal, { ...bare, again: true }, b);
  match(changed, /\nYour last plan is still in the file\. It was written for other words of your user, so go through it once more\.\n/);
});

test('a stage: what comes now, what comes later, and what the chats wrote down', () => {
  const text = planText(ME, { ...stage, wish: 'Notes first', notes: [{ card: 'C02', who: 'birch', text: 'dates are texts' }] }, bare, b);
  match(text, /^PLAN JOB for cedar\. Your user has tried the prototype\. Plan the next stage\.\n/);
  match(
    text,
    /\nThis stage:\n {2}\| Weekly statistics\nWhat your user wants changed or added first:\n {2}\| Notes first\nWhat comes after it:\n {2}\| Sharing\n {2}\| Print\n/,
  );
  match(text, /already lists under "later" what comes after this stage\. Keep these lines, or change them if the goal needs it\./);
  match(text, /What the chats wrote down while they built it:\n {2}\| C02 \(birch\): dates are texts\n/);
  match(text, /\nGive each feature its own test file\. Change the guide only where it would become wrong\.\n/);
  match(planText(ME, { ...stage, tried: false }, bare, b), /The prototype is built, and your user goes on without trying it\./);
  match(planText(ME, { ...stage, first: false }, bare, b), /The last stage is nearly built\./);
});

test('a feature that does not work, a report, a stopped card, and a broken project', () => {
  const [, , feature, report, repair, card] = all.map((about) => planText(ME, about, bare, b));
  match(feature!, /Your user tried the feature "CSV export" and it does not work\.\n\nWhat your user says:\n {2}\| It opens in one column\n/);
  match(feature!, /"features": \[\{"id": "export", "title": "CSV export", "finish": "<the last new card>", "try": \{ \.\.\. \}\}\]/);
  match(feature!, /Give each feature its own test file\./);
  const byChat = planText(ME, { kind: 'feature', id: 'e', title: 'E', by: 'birch', text: 'no', pictures: ['1.png'] }, bare, b);
  match(byChat, /birch tried the feature "E" and it does not work\.\n\nWhat birch says:\n {2}\| no\nPictures: \.cardcrew\/pictures\/1\.png\n/);
  match(byChat, /do what birch did, see it happen/);
  match(report!, /Your user reports a problem\.\n\nWhat your user says:\n {2}\| What happens: it hangs\n/);
  match(
    report!,
    /Find the cause yourself first\. Name the feature that you repair again, or make a new one for the repair, with a finish card, a proof and steps to try\./,
  );
  for (const text of [feature!, report!, repair!]) match(text, /\n\nTo run something there: \.\/\.cardcrew\/crew run \S+ 'the command'\n\n/);
  match(repair!, /The end of the output:\n {2}\| Error: boom\n/);
  match(repair!, /only \{"for_owner": \["what your user has to do"\]\}\./);
  match(card!, /Card C07 is stopped and needs your decision\.\n\nWhy it stopped:\n {2}\| cedar: needs lib\/parse\.js\n/);
  match(card!, /"replaces": "C07"/);
  match(card!, /\{"drop": \["C07"\]\}\. Keep the feature "cli"\./);
});

test('a plan with problems, and one that is questioned once', () => {
  equal(
    refused(ME, ['C01: no goal.', 'C02: no check.']),
    'The plan is not ready yet:\n  1. C01: no goal.\n  2. C02: no check.\nChange .cardcrew/notes/cedar-plan.json, then run: ./.cardcrew/crew plan cedar-1234',
  );
  equal(
    questioned(ME, ['Is it big?']),
    'Not sent yet. Look at these once more:\n  1. Is it big?\nIf they are right as they are, run the same command again. If not, change .cardcrew/notes/cedar-plan.json first.\nNow run: ./.cardcrew/crew plan cedar-1234',
  );
});
