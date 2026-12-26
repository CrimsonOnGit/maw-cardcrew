// The words about a command that a chat has run in its folder.
import { nowRun, type Others } from './common.ts';

/** So much of an output is shown. More than of a failed check, because the chat has asked for it. */
const SHOWN = 12_000;

export interface Ran {
  folder: string;
  /** null: it did not end by itself. */
  code: number | null;
  output: string;
  /** It was stopped after so many seconds. */
  stopped?: number;
}
export function ran({ folder, code, output, stopped }: Ran, others: Others): string {
  const text = output.replaceAll('\r\n', '\n').trimEnd(),
    how = stopped
      ? `it was stopped after ${stopped} seconds, with everything it had started`
      : code === null
        ? 'it was ended from outside'
        : `it ended with code ${code}`;
  const what = !text
    ? ' It printed nothing.'
    : ` ${text.length > SHOWN ? 'The end of what it printed' : 'It printed'}:\n${others(text.slice(-SHOWN).toWellFormed())}`;
  const hint = stopped
    ? "\n\nA program that does not end by itself, such as a server, must be started and used in one command: 'npm start & sleep 5; curl http://localhost:3000'"
    : '';
  return `In ${folder} ${how}.${what}${hint}\n\nGo on with your job.`;
}

export const withoutJob = (me: string): string => `You have no job right now, so there is no folder to run it in.\n${nowRun(me)}`;
export const tooBusy = (seconds: number): string => `It did not start within ${seconds} seconds, because this PC is busy with other checks. Run it again.`;
/** Nothing of such a card runs before the owner has seen it. */
export const notBeforeTheClick = 'It cannot run yet: the card brings new packages or a protected file, so your user looks at it first. Hand it in as it is.';
