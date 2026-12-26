// What a chat has written into its note file: is there evidence for each line, and a reason?
import { deepEqual, equal } from 'node:assert/strict';
import { test } from 'node:test';
import { elsewhereIn, forOthers, reasonIn, stepsWithout, triedIn, verdictIn } from '../src/coordinator/notes.ts';
import { workForm } from '../src/shared/texts.ts';
import { form } from '../src/coordinator/texts/jobs.ts';

test('a form that is still empty has no evidence and no reason', () => {
  deepEqual(verdictIn(form(3), 3), { missing: [1, 2, 3], problems: '' });
  equal(reasonIn(form(3)), '');
  equal(reasonIn('\ufeff' + form(2).replaceAll('\n', '\r\n') + '\r\n'), '');
});
test('evidence may stand behind the colon, below it, or over several lines', () => {
  const text = `Line 1, what I ran and what I saw: ran node cli.js, saw 5000 m
Line 2, what I ran and what I saw:
node cli.js 5 km kg
exit code 1
**Line 3**: tests pass, 12 of 12
Problems I found: `;
  deepEqual(verdictIn(text, 3), { missing: [], problems: '' });
  deepEqual(verdictIn(text.replaceAll('\n', '\r\n'), 4).missing, [4]);
  deepEqual(verdictIn('Line 1: yes\nLine 2: fine', 2).missing, [1, 2], 'a word is no evidence');
});
test('line 1 is not line 10', () => {
  const text = Array.from({ length: 10 }, (_, n) => `Line ${n + 1}: ${n === 0 ? '' : 'I ran it and saw it'}`).join('\n');
  deepEqual(verdictIn(text, 10).missing, [1]);
});
test('problems, and a reason without the empty lines of the form', () => {
  const text = `${form(1)}line 2 prints a stack trace\nand nothing else`;
  equal(verdictIn(text, 1).problems, 'line 2 prints a stack trace\nand nothing else');
  equal(reasonIn(form(2) + '\nI cannot review this, no browser'), 'I cannot review this, no browser');
  equal(reasonIn('too hard'), '', 'that is no reason');
});
test('what is wrong, but not because of this card, is no evidence and no problem of the card', () => {
  const note = (words: string): string => form(1).replace('this card: ', `this card: ${words}`);
  deepEqual(verdictIn(note('the clock in lib/time.js is an hour late'), 1), { missing: [1], problems: '' });
  equal(elsewhereIn(note('the clock in lib/time.js\nis an hour late')), 'the clock in lib/time.js\nis an hour late');
  for (const nothing of ['', 'none', 'Nothing.', 'no', '-', 'n/a', 'None found.', 'nothing else']) equal(elsewhereIn(note(nothing)), '', nothing);
  equal(elsewhereIn('Line 1: I ran it and saw it\nProblems I found: '), '');
  equal(reasonIn(form(2)), '');
});
test('a try has a line for each step', () => {
  deepEqual(stepsWithout('', 2), [1, 2]);
  deepEqual(stepsWithout('I ran it, it shows 5000 m', 2), [2]);
  deepEqual(stepsWithout('I ran it, it shows 5000 m\nNOT TRIED: I have no window', 2), []);
  deepEqual(stepsWithout('2. saw the error\n\nmore about it', 2), [1]);
  deepEqual(stepsWithout('Step 1: ran it, fine\nStep 2: NOT TRIED: no window', 2), []);
  deepEqual(stepsWithout('1. ran it, fine\n2. NOT TRIED:', 2), [2], 'a reason is missing');
});
test('what the next chats should know is short, and a few letters are nothing', () => {
  equal(forOthers(' ok \n'), '');
  equal(forOthers('dates are kept as text\n'), 'dates are kept as text');
  equal(forOthers('x'.repeat(900)).length, 500);
});

test('what a chat has tried itself, and what it leaves for the next ones', () => {
  const form = workForm();
  equal(triedIn(form), '');
  equal(forOthers(form), '');
  equal(reasonIn(form), '');
  const note = form.replace('saw: ', 'saw: I bought a tank.\nIt drove over\ntwo of them.').replace('chats: ', 'chats: tanks live in units.js');
  equal(triedIn(note), 'I bought a tank.\nIt drove over\ntwo of them.');
  equal(forOthers(note), 'tanks live in units.js');
  equal(triedIn(form.replace('saw: ', 'saw: ok')), '', 'that says nothing');
  equal(triedIn('the format is a, b'), '');
  equal(forOthers('the format is a, b'), 'the format is a, b');
  equal(forOthers(`the format is a, b\n${form}`), 'the format is a, b');
  equal(reasonIn(`It needs another file.\n${form}`), 'It needs another file.');
});
