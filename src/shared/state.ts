// The folder in which MAW Cardcrew keeps what belongs to one project. It lies outside of the project, so nothing of it can get into a hand-in.
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { writeWhole } from './disk.ts';

/** The folder for all projects of this account. */
export function stateRoot(platform: string = process.platform, env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  if (platform === 'win32') return path.win32.join(env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local'), 'maw-cardcrew');
  return path.posix.join(home, '.local', 'share', 'maw-cardcrew');
}

/** My game-1a2b3c4d: the same for every way to write the path. */
export async function projectId(root: string): Promise<string> {
  const real = await new Promise<string>((done, fail) => realpath.native(root, (error, found) => (error ? fail(error) : done(found))));
  return `${path.basename(real) || 'project'}-${createHash('sha256').update(real).digest('hex').slice(0, 8)}`;
}

// ---- keys that lie there ----

/** On Linux nobody else on this PC may look into it. On Windows the folder of the account sees to that. */
export const makeState = async (state: string): Promise<void> => void (await mkdir(state, { recursive: true, mode: 0o700 }));

const PROOF = 'proof.key';
/** Whoever has it can prove that it is the MAW Cardcrew of this project. null: there is none yet. */
export async function proofKey(state: string): Promise<Buffer | null> {
  const key = Buffer.from(await readFile(path.join(state, PROOF), 'utf8').catch(() => ''), 'hex');
  return key.length === 32 ? key : null;
}
export const saveProofKey = (state: string, key: Buffer): Promise<void> => writeWhole(path.join(state, PROOF), key.toString('hex'));

/** maple-8f2a. The name comes from a command, so it must not lead anywhere else. */
const NAME = /^[a-z]+\d*-[0-9a-f]{4}$/;
const chatFile = (state: string, chat: string): string => path.join(state, 'chats', `${chat}.key`);

export async function saveChatKey(state: string, chat: string, key: string): Promise<void> {
  if (!NAME.test(chat)) throw new Error('This is not the name of a chat.');
  await makeState(state);
  await writeWhole(chatFile(state, chat), key);
}
export const chatKey = async (state: string, chat: string): Promise<string | null> =>
  NAME.test(chat) ? readFile(chatFile(state, chat), 'utf8').catch(() => null) : null;
