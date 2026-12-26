#!/usr/bin/env node
// `crew`, the command that chats run.
import { crew } from '../shared/local.ts';

// If the app of the chat ends the command, only the shell around it may end. Then nobody hears the answer any more.
const above = [process.ppid, Number(process.env.CREW_SHELL)].filter((id) => id > 1);
setInterval(() => {
  try {
    for (const id of above) process.kill(id, 0);
  } catch {
    process.exit(1);
  }
}, 1000).unref();

const print = (text: string): Promise<void> => new Promise((done, fail) => process.stdout.write(`${text}\n`, (error) => (error ? fail(error) : done())));
process.stdout.on('error', () => process.exit(1));
process.exitCode = await crew({ args: process.argv.slice(2), cwd: process.cwd(), mark: process.env.CLAUDE_CODE_SESSION_ID ?? '', print });
process.exit();
