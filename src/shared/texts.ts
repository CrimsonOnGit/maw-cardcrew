// Texts that chats read.

/** maple-8f2a: maple */
export const short = (name: string): string => name.replace(/-[0-9a-f]{4}$/, '');

/** The lines that a chat fills in before it hands in a card. */
export const TRIED = 'What I tried myself, and what I saw: ';
export const NEXT = 'For the next chats: ';
export const workForm = (): string => `${TRIED}\n${NEXT}\n`;

/** So much of an output is shown. */
const SHOWN = 3000;

const count = (n: number, thing: string): string => `${n} ${thing}${n === 1 ? '' : 's'}`;
const duration = (seconds: number): string => (seconds % 60 ? count(seconds, 'second') : count(seconds / 60, 'minute'));

interface Failed {
  /** "The check", "Setup", or which proof. */
  what: string;
  command: string;
  output: string;
  /** For a proof. */
  expected?: string;
  /** It was stopped after so many seconds. */
  stopped?: number;
}
export function failed({ what, command, output, expected, stopped }: Failed): string {
  const how = stopped ? `was stopped after ${duration(stopped)}` : expected === undefined ? 'failed' : 'does not show the expected text';
  return [
    `${what} ${how}.`,
    `Command: ${command}`,
    ...(expected === undefined ? [] : [`Expected in the output: ${expected}`]),
    output.replaceAll('\r\n', '\n').trimEnd().slice(-SHOWN) || '(it printed nothing)',
  ].join('\n');
}
export const proofOf = (card: string, title: string): string => `The proof of card ${card} (${title})`;

export const notShown = (card: string, command: string, expected: string): string =>
  `${card}: its proof does not show the fault. "${command}" prints "${expected}" today already. Choose one that fails now and passes after the repair.`;

export const COMMANDS = `The commands of the crew. Behind each stands your name, such as maple-8f2a:
  next       gives you a job, or waits for one
  check      runs the check of your card on your files as they are
  run        runs a command in your folder: run <your name> 'the command'
  submit     hands in your card, and gives you the next job
  need       asks for one more file: need <your name> path/of/the/file
  giveback   gives your job back, with the reason from your note file
  approve    ends a review or a try: everything is right
  changes    ends a review or a try: something is wrong, see your note file
  plan       checks and sends your plan file
  help       shows this list and your job
If you have no name yet: join <code>`;
