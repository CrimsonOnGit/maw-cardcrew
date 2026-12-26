// The short command of the chats: it finds the crew, passes the command on, prints the answer, and only then notes that it was read.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { waits } from './apps.ts';
import { writeWhole } from './disk.ts';
import type { Where } from './launch.ts';
import { chatKey, proofKey } from './state.ts';
import { COMMANDS } from './texts.ts';
import { whoIsThere } from './who.ts';

export interface Call {
  args: string[];
  cwd: string;
  /** What the app says about the session of the chat, or ''. */
  mark: string;
  /** Comes when the text is really out. It fails if nobody reads it. */
  print: (text: string) => Promise<void>;
  /** For so many seconds it looks for a crew that does not answer. */
  patience?: number;
}

/** What it remembers of a chat, beside its note file. */
interface Memory {
  /** The number of the last answer that the chat has read. */
  seen: number;
  /** How often in a row the crew could not be reached. */
  missed: number;
  app: string;
}
interface Said {
  status: number;
  body: { no?: number; text?: string; id?: string; app?: string };
}

const PATIENCE = 60,
  AGAIN = 500;
const NEXT = './.cardcrew/crew next';
const NOT_HERE = 'This is not a MAW Cardcrew folder. Go to the project folder first.';
const NO_NOTES = 'The folder .cardcrew/notes cannot be written. Stop here and tell your user.';
const OFF = 'The crew cannot be reached at the moment. Your files are safe. Wait a minute and run the same command again.';
const stillOff = (chat: string): string =>
  `The crew still cannot be reached. Stop here and tell your user: "The crew is paused. Write continue when it runs again."\nThen run: ${NEXT} ${chat}`;
const unknownName = (name: string): string => `The crew does not know the name "${name}". Use the full name you got when you joined, such as maple-8f2a.`;

/** The answer is the exit code. */
export async function crew({ args, cwd, mark, print, patience = PATIENCE }: Call): Promise<number> {
  const [command = 'help', name = '', ...rest] = args,
    place = findPlace(cwd);
  const end = async (text: string, code = 1): Promise<number> => (await print(text), code);
  if (!place) return end(NOT_HERE);
  const where = async (): Promise<Where> => JSON.parse(await readFile(place, 'utf8')) as Where;
  const { root, state } = await where();
  const commands = [...COMMANDS.matchAll(/^ {2}(\w+)/gm)].map((found) => found[1]!);
  if (command !== 'join' && !commands.includes(command)) return end(`There is no command "${command}".\n${COMMANDS}`);
  if (command === 'help' && !name) return end(COMMANDS, 0);
  if (!name)
    return end(
      command === 'join' ? 'The code is missing. Ask your user for the whole line.' : `Your name is missing. ${unknownName('').replace(/^.*?\. /, '')}`,
    );

  const joins = command === 'join',
    key = joins ? '' : await chatKey(state, name);
  if (key === null) return end(unknownName(name));
  if (command === 'run' && !oneCommand(rest).trim())
    return end(`Say what should run, in quotes behind your name. For example: ./.cardcrew/crew run ${name} 'node --version'`);
  const file = path.join(root, '.cardcrew', 'notes', `.${joins ? 'new' : name}.json`),
    memory = await recall(file);
  const remember = (more: Partial<Memory>, to = file): Promise<boolean> =>
    writeWhole(to, JSON.stringify(Object.assign(memory, more))).then(
      () => true,
      () => false,
    );
  // Whoever cannot note that an answer was read would hear the same one for ever.
  if (!joins && !(await remember({}))) return end(NO_NOTES);

  const start = performance.now(),
    most = waits(memory.app) * 1000;
  let lost: number | null = null;
  for (;;) {
    const said = await send(
      await where(),
      command,
      key,
      joins
        ? { code: name, mark }
        : { seen: memory.seen, ...(command === 'need' ? { path: rest.join(' ') } : command === 'run' ? { command: oneCommand(rest) } : {}) },
    );
    if (said?.status === 200 && said.body.text !== undefined) {
      const { text, no, id, app } = said.body;
      await print(text);
      const noted = joins
        ? !id || (await remember({ seen: 0, missed: 0, app: app ?? '' }, path.join(path.dirname(file), `.${id}.json`)))
        : await remember({ missed: 0, ...(no === undefined ? {} : { seen: no }) });
      return noted ? 0 : end(NO_NOTES);
    }
    if (said?.status === 401) return end(unknownName(name));
    lost ??= performance.now();
    if (performance.now() + AGAIN > Math.min(lost + patience * 1000, start + most)) break;
    await sleep(AGAIN);
  }
  if (joins) return end(OFF);
  await remember({ missed: memory.missed + 1 });
  return end(memory.missed < 3 ? OFF : stillOff(name), 0);
}

/** One word is a whole command for sh. Several words are its parts, and each stays one word. */
function oneCommand(words: string[]): string {
  if (words.length < 2) return words[0] ?? '';
  // cmd knows no single quotes, so a command between them arrives in pieces.
  const all = words.join(' ');
  if (/^'[^]*'$/.test(all) && words[0] !== "'") return all.slice(1, -1);
  return words.map((word) => (/^[\w./:=@%+,-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`)).join(' ');
}

/** The nearest one counts: the project, or the folder of a card. */
function findPlace(cwd: string): string | null {
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    const file = path.join(dir, '.cardcrew', 'where.json');
    if (existsSync(file)) return file;
    if (dir === path.dirname(dir)) return null;
  }
}

async function recall(file: string): Promise<Memory> {
  const start: Memory = { seen: 0, missed: 0, app: '' };
  try {
    return { ...start, ...(JSON.parse(await readFile(file, 'utf8')) as Partial<Memory>) };
  } catch {
    return start;
  }
}

/** null: the crew does not run, or its answer did not arrive. The key goes only to the program that has proved who it is. */
async function send({ port, project, state }: Where, command: string, key: string, more: object): Promise<Said | null> {
  const proof = await proofKey(state);
  if (!proof || (await whoIsThere(port, project, proof)) !== 'here') return null;
  const said = await new Promise<Said | null>((done) => {
    const request = http.request(
      { host: '127.0.0.1', port, path: `/v1/${command}`, method: 'POST', agent: false, headers: key ? { authorization: `Bearer ${key}` } : {} },
      (answer) => {
        const parts: Buffer[] = [];
        answer.on('data', (part: Buffer) => parts.push(part));
        answer.on('error', () => done(null));
        answer.on('end', () => {
          try {
            done({ status: answer.statusCode!, body: JSON.parse(Buffer.concat(parts).toString()) as Said['body'] });
          } catch {
            done(null);
          }
        });
      },
    );
    request.on('error', () => done(null));
    request.end(JSON.stringify({ project, ...more }));
  });
  return said;
}
