// What all texts for chats share: the command, the note file, and the bar in front of everything that others have written.
import { bar } from '../../shared/clean.ts';
import { short } from '../../shared/texts.ts';

export const CREW = './.cardcrew/crew';
/** next, maple-8f2a: ./.cardcrew/crew next maple-8f2a */
export const run = (command: string, me: string, file = ''): string => `${CREW} ${command} ${me}${file && ` '${file}'`}`;
/** For anything that a chat wants to try itself. */
export const runThis = (me: string): string => run('run', me, 'the command');
export const nowRun = (me: string): string => `Now run: ${run('next', me)}`;

/** A name with one of these letters could mean something in a shell. It is named, but never put into a command. */
export const fitsInCommand = (file: string): boolean => !/['"`&|<>^%!\u0000-\u001f]/.test(file);

export const noteFile = (me: string): string => `.cardcrew/notes/${short(me)}.md`;
export const planFile = (me: string): string => `.cardcrew/notes/${short(me)}-plan.json`;

/** Puts the words of others behind a bar. pad: what stands before the bar. */
export type Others = (text: string, pad?: string) => string;
export const others =
  (names: string[], root: string): Others =>
  (text, pad = '  ') =>
    bar(text.trimEnd(), names, root).replace(/^/gm, pad);

export const list = (lines: string[]): string => lines.map((line) => `  ${line}`).join('\n');
export const numbered = (lines: string[]): string => list(lines.map((line, n) => `${n + 1}. ${line}`));
/** 1 card, 2 cards */
export const count = (n: number, thing: string): string => `${n} ${thing}${n === 1 ? '' : 's'}`;

const MOST = 10;
/** Names of files. A test can leave hundreds of them behind. */
export const names = (files: string[]): string =>
  files.length > MOST + 1 ? `${files.slice(0, MOST).join(', ')} and ${files.length - MOST} more` : files.join(', ');

/** For apps that end a command after a while, unless it names a longer time itself. */
export const LIMIT = 'Give every crew command a time limit of 5 minutes.';
