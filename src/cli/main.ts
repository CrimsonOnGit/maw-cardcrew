#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';

interface Command {
  does: string;
  run: () => number | Promise<number>;
}

/** null: nobody sits at this window. */
async function ask(question: string): Promise<string | null> {
  if (!process.stdin.isTTY) return null;
  const line = createInterface({ input: process.stdin, output: process.stdout });
  line.on('SIGINT', () => process.emit('SIGINT'));
  try {
    return await line.question(question);
  } finally {
    line.close();
  }
}

const packageFile = new URL('../../package.json', import.meta.url);
const version = (JSON.parse(readFileSync(packageFile, 'utf8')) as { version: string }).version;

const commands: Record<string, Command> = {
  up: {
    does: 'Starts the crew for the project in this folder',
    run: async () => {
      // Older versions of Node cannot even load the rest.
      if (Number(process.versions.node.split('.')[0]) < 24) {
        console.error(`This is Node ${process.versions.node}. MAW Cardcrew needs Node 24 or newer: https://nodejs.org`);
        return 1;
      }
      const { up } = await import('./up.ts'),
        { stateRoot } = await import('../shared/state.ts'),
        { openInBrowser } = await import('../shared/browser.ts');
      let stop: (() => Promise<void>) | undefined;
      for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const)
        process.on(signal, () => {
          console.log('\nStopping. The chats wait until you start again.');
          void Promise.resolve(stop?.()).finally(() => process.exit(0));
        });
      return up({
        root: process.cwd(),
        home: stateRoot(),
        args: process.argv.slice(3),
        say: (text) => console.log(text),
        ask,
        open: openInBrowser,
        started: (site) => (stop = () => site.stop()),
      });
    },
  },
  help: {
    does: 'Shows this list',
    run: () => {
      console.log(`MAW Cardcrew ${version}\n`);
      for (const [name, command] of Object.entries(commands)) console.log(`  maw-cardcrew ${name.padEnd(8)} ${command.does}`);
      return 0;
    },
  },
  version: {
    does: 'Shows the version',
    run: () => {
      console.log(version);
      return 0;
    },
  },
};

const name = (process.argv[2] ?? 'help').replace(/^--/, '');
if (Object.hasOwn(commands, name)) {
  try {
    process.exitCode = await commands[name]!.run();
  } catch (error) {
    console.error(`Something went wrong: ${(error as Error).message}`);
    process.exitCode = 1;
  }
} else {
  console.error(`There is no command "${name}". Run: maw-cardcrew help`);
  process.exitCode = 1;
}
