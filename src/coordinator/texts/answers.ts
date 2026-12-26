// What became of a command, and what a chat hears later about something it did.
import { MOST_BYTES, type Trouble } from '../../shared/hand-in.ts';
import { badPath, unstorable } from '../../shared/paths.ts';
import { TRIED } from '../../shared/texts.ts';
import type { Said } from '../desk.ts';
import type { Told } from '../rows.ts';
import { count, CREW, fitsInCommand, names, noteFile, run, runThis, type Others } from './common.ts';
import { questioned, refused } from './plans.ts';

export interface Around {
  me: string;
  others: Others;
  /** Why this card waits for a click of the owner. */
  clicks: (card: string) => 'packages' | 'protected';
  /** The card has left the chat, so a file that stayed behind cannot be asked for any more. */
  handedIn?: boolean;
}

const LOST = 'The answer to your last command did not arrive, so here it is again.';
/** command: the new one, if it was not carried out. */
export const again = (command: string | undefined): string => LOST + (command ? ` Your command ${command} was not carried out.` : '');

const wentBack = (card: string): string => `${card} went back to the others. Your work is saved, and the next chat can use it.`;
const ANSWERED = 'Your user has answered meanwhile. Thank you.';
const folder = (card: string, round: number): string => `.cardcrew/work/${card}-${round}`;

/** It hears that once, with its next command. */
export function later({ what, card, try: round, text = '' }: Told, { me, others, clicks }: Around): string {
  switch (what) {
    case 'in':
      return `${card} is handed in. Its check passed, and another chat will review it.`;
    case 'click':
      return `${card} is handed in. ${clicks(card) === 'packages' ? 'It installs new packages' : 'It changes a protected file'}, so your user looks at it first.`;
    case 'failed':
      return `The check of ${card} failed. This is the end of its output:\n${others(text)}\nFix it in ${folder(card, round)}, then run: ${run('submit', me)}`;
    case 'passed':
      return `The check of ${card} passed.\nWhen every line of the card is true, run: ${run('submit', me)}`;
    case 'over':
      return `The check of ${card} failed for the fifth time, so this try ends. Your work is saved for the next chat.`;
    case 'again':
      return `The crew was restarted during your check. ${text ? `Run it again: ${run('check', me)}` : `Hand in again: ${run('submit', me)}`}`;
    case 'late':
      return wentBack(card);
    case 'answered':
      return ANSWERED;
    case 'fine':
      return 'The project works again, so no repair is needed. Thank you.';
  }
}

/** '' if there is nothing to say yet. */
export function afterCommand(said: Said, around: Around): string {
  const { command, about, result, more = {} } = said,
    { me } = around;
  if (!result.ok) return notCarriedOut(said, around);
  switch (command) {
    case 'submit':
    case 'check':
      return behind(me, more.left ?? [], more.ignored ?? [], around.handedIn);
    case 'need': {
      const where = folder(more.card!, said.try!),
        yes =
          result.note === 'already yours' ? `${about} is on your card already. You may change it in ${where}.` : `You may change ${about} now, in ${where}.`;
      return `${yes} Go on, and run ${run('submit', me)} when it is finished.`;
    }
    case 'giveback':
      return more.kind === 'plan' ? 'Your user will see your reason.' : `${about} is given back with your reason. Thank you.`;
    case 'approve':
      return more.kind === 'test' ? 'Thank you. Your user sees what you tried.' : 'Your review is recorded. Thank you.';
    case 'changes':
      if (more.kind !== 'test') return 'Your review is recorded. Thank you.';
      return more.toOwner ? 'Thank you. Your user sees what you found.' : 'Thank you. The planner looks for the cause.';
    case 'plan': {
      if (result.note === 'note') return 'Your user will see what you wrote. Thank you.';
      const size = `${count(more.cards ?? 0, 'card')}${(more.side ?? 0) > 1 ? `, ${more.side} can run side by side` : ''}.`;
      return result.note === 'counts' ? `Your user is away, so the plan counts already: ${size}` : `The plan is with your user: ${size}`;
    }
  }
  return '';
}

/** Files that were not taken. */
export function behind(me: string, left: string[], ignored: string[], handedIn = false): string {
  const lines: string[] = [];
  if (left.length) {
    const file = left.find(fitsInCommand),
      wanted = file ? `run ${run('need', me, file)}, then submit again.` : 'give it a name of plain letters first.';
    lines.push(`Not taken, because they are not on your card: ${names(left)}.${handedIn ? '' : ` If the card needs one of them, ${wanted}`}`);
  }
  if (ignored.length) lines.push(`Not taken, because git ignores them: ${names(ignored)}.`);
  return lines.join('\n');
}

function notCarriedOut({ command, about, try: round = 0, result, more = {} }: Said, { me, others }: Around): string {
  const note = noteFile(me),
    dir = folder(about, round),
    test = more.kind === 'test',
    same = run(command, me),
    not = command === 'check' ? 'Not checked' : 'Not handed in',
    then = `After that, run: ${same}. If that is not possible, write the reason into ${note} and run ${run('giveback', me)}.`;
  if (command === 'need' && result.ok === false && !['NOT_OPEN', 'STALE'].includes(result.code)) {
    if (!about) return `Say which file: ${CREW} need ${me} path/of/the/file`;
    return `${noFile(result.code, about)}\nIf you can finish without it, go on. If not, write the reason into ${note} and run ${run('giveback', me)}`;
  }
  switch (result.ok === false && result.code) {
    case 'NOTHING': {
      const instead = more.inRoot?.length
        ? `\nThese files changed in the project folder instead: ${names(more.inRoot)}. Make your change in ${dir}. Leave the project folder alone, because your user may be working there.`
        : '';
      return `Not handed in. Nothing has changed in ${dir} yet.${instead}\nWhen it is done, run: ${run('submit', me)}`;
    }
    case 'UNTRIED':
      return `Not handed in yet. Use what you have made yourself first, the way your user would, in the running project: ${runThis(me)}\nThen write into ${note}, behind "${TRIED.trim()}", what you did and what you saw. If there is nothing to use, write why.\nThen run: ${same}`;
    case 'TROUBLE':
      return `${not}. ${more.trouble!.map(inWords).join('\n')}\n${then}`;
    case 'UNREADABLE':
      return `${not}, because a file could not be read:\n${others(more.words ?? '')}\nStop the programs that you started in ${dir}.\n${then}`;
    case 'NO_COMMAND':
      return `This card has no command that checks it. Read your work against every "done when" line.\nWhen it is finished, run: ${run('submit', me)}`;
    case 'NO_REASON':
      return `Write the reason into ${note} first, then run: ${same}`;
    case 'EMPTY':
      return `Not approved. ${note} is still empty.`;
    case 'EVIDENCE': {
      const missing = more.missing!,
        which = missing.map((n, at) => `${at ? '' : test ? 'Step' : 'Line'}${at ? (test ? 'step' : 'line') : ''} ${n}`).join(' and '),
        has = missing.length > 1 ? 'have' : 'has';
      return test
        ? `${which} ${has} no line yet. Write into ${note} what you did and what you saw, or NOT TRIED: why. Then run the same command again: ${same}`
        : `${which} ${has} no evidence yet. Write into ${note} what you ran and what you saw, then run the same command again: ${same}`;
    }
    case 'NO_PROBLEM':
      return test
        ? `Write into ${note} first what you did, what you expected and what happened.\nThen run: ${same}`
        : `Write the problem after "Problems I found:" in ${note}: which line is not true, what you ran, and what you saw.\nThen run: ${same}`;
    case 'TOUCHED':
      return `You changed ${names(more.touched!)} in the review folder. Such changes are thrown away. If the card needs them, write that down and run ${run('changes', me)}. If not, run ${run('approve', me)} again.`;
    case 'PROBLEMS':
      return refused(me, more.problems ?? (result.ok === false && 'problems' in result ? (result.problems ?? []) : []));
    case 'WARNINGS':
      return questioned(me, more.problems ?? []);
    case 'CHECKING':
      return '';
    case 'NOT_OPEN': {
      const kind = { submit: 'card', check: 'card', need: 'card', approve: 'review', changes: 'review', plan: 'plan job' }[command] ?? 'job';
      return `You have no ${kind} open.`;
    }
  }
  if (more.kind === 'plan' || command === 'plan') return 'Your planning job has changed meanwhile, so this plan does not count.';
  if (test) return ANSWERED;
  if (command === 'approve' || command === 'changes') return `Another chat has reviewed ${about} meanwhile.`;
  return more.kind === 'review' ? `Another chat has reviewed ${about} meanwhile.` : wentBack(more.card ?? about);
}

function noFile(code: string, file: string): string {
  if (code === 'BUSY') return `Another card needs ${file} right now.`;
  if (code === 'PROTECTED') return `${file} is protected. Only a card that names it may change it.`;
  if (code === 'TOO_MANY') return 'This card has already got three more files.';
  if (badPath(file)) return `${file} lies outside of the project. Ask for a file of the project.`;
  if (unstorable(file)) return `Windows cannot store the name ${file}. Use another name.`;
  return `${file.replace(/[\\/]+$/, '')} is a folder. Ask for one file.`;
}

function inWords({ why, path = '', line, twin }: Trouble): string {
  switch (why) {
    case 'key':
      return `Line ${line} of ${path} looks like a key. Take it out and read it from a setting.`;
    case 'size':
      return `${path} is larger than ${MOST_BYTES >> 20} MB.`;
    case 'link':
      return `${path} is a link. Put a normal file in its place.`;
    case 'project':
      return `${path} is a git project of its own. Remove it.`;
    case 'name':
      return `Windows cannot store the name ${path}. Use another name.`;
    case 'case':
      return `${path} and ${twin} differ only in upper and lower case. Use another name.`;
    case 'not on the card':
      return `${path} is not on your card, so it has to stay. Put it back.`;
    default:
      return 'The work did not arrive as a whole.';
  }
}
