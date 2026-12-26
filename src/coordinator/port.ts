// At which port the crew of a project listens, and on which branch it works. Both stay the same from one start to the next.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { writeWhole } from '../shared/disk.ts';
import { proofKey } from '../shared/state.ts';
import { askToShow, whoIsThere } from '../shared/who.ts';

export interface Start {
  port: number;
  branch: string;
}
const fileOf = (state: string): string => path.join(state, 'start.json');
export const lastStart = (state: string): Promise<Start | null> =>
  readFile(fileOf(state), 'utf8').then(
    (text) => JSON.parse(text) as Start,
    () => null,
  );
export const noteStart = (state: string, start: Start): Promise<void> => writeWhole(fileOf(state), JSON.stringify(start));

/** Is it running? Then it opens its page again. */
export async function comesBack(state: string, project: string): Promise<boolean> {
  const [last, key] = await Promise.all([lastStart(state), proofKey(state)]);
  if (!last || !key || (await whoIsThere(last.port, project, key)) !== 'here') return false;
  await askToShow(last.port, project, key);
  return true;
}

/** Below the ports that the system gives to programs by itself. */
const FROM = 21_000,
  COUNT = 8000;
const isFree = (port: number): Promise<boolean> =>
  new Promise((done) => {
    const probe = net.createServer();
    probe.once('error', () => done(false)).listen(port, '127.0.0.1', () => probe.close(() => done(true)));
  });

/** One that nobody uses right now, for a program that runs only for a short while. */
export const anyPort = (): Promise<number> =>
  new Promise((done, failed) => {
    const probe = net.createServer();
    probe.once('error', failed).listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => done(port));
    });
  });

/** The one it had, or else the next free one. */
export async function choosePort(state: string, project: string): Promise<number> {
  const first = createHash('sha256').update(project).digest().readUInt32BE() % COUNT,
    last = (await lastStart(state))?.port;
  if (last && (await isFree(last))) return last;
  for (let n = 0; n < COUNT; n++) {
    const port = FROM + ((first + n) % COUNT);
    if (port !== last && (await isFree(port))) return port;
  }
  throw new Error('There is no free port on this PC.');
}
