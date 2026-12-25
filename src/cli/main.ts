#!/usr/bin/env node
import { readFileSync } from 'node:fs';

interface Command {
  does: string;
  run: () => number;
}

const packageFile = new URL('../../package.json', import.meta.url);
const version = (JSON.parse(readFileSync(packageFile, 'utf8')) as { version: string }).version;

const commands: Record<string, Command> = {
  up: {
    does: 'Starts the crew for the project in this folder',
    run: () => {
      console.error('This part of MAW Cardcrew is not built yet.');
      return 1;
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
  process.exitCode = commands[name]!.run();
} else {
  console.error(`There is no command "${name}". Run: maw-cardcrew help`);
  process.exitCode = 1;
}
