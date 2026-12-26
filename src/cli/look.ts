// `look`: every chat can use the project in a real browser, whatever its own app can do.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { browserOf, Chrome } from '../look/chrome.ts';
import { addressIn, answers, look } from '../look/look.ts';
import { HELP, stepIn, type Step } from '../look/steps.ts';

const print = (line: string): void => void process.stdout.write(`${line}\n`);
const PICTURES = '.cardcrew/pictures';
/** Chats run their commands from the project, and this runs in the folder of a card. So the pictures are named from the project. */
async function shownFrom(cwd: string): Promise<string> {
  const { root = cwd } = await readFile(path.join(cwd, '.cardcrew', 'where.json'), 'utf8').then(
    (text) => JSON.parse(text) as { root?: string },
    () => ({ root: cwd }),
  );
  return path.relative(root, path.join(cwd, PICTURES)).replaceAll('\\', '/');
}

async function main([where, ...words]: string[]): Promise<number> {
  if (!where || /^-*help$/.test(where)) return (print(HELP), where ? 0 : 1);
  const steps = words.map(stepIn),
    wrong = steps.filter((step) => typeof step === 'string');
  if (wrong.length) return (print(`${wrong.join('\n')}\n\n${HELP}`), 1);
  const file = browserOf();
  if (!file) return (print('This PC has no Chrome, Edge or Chromium. Write that into your note file, and try it without a browser.'), 1);
  const address = addressIn(where, process.cwd());
  if (!(await answers(address))) return (print(`Nothing answers at ${address}. Is it started in the same command, and does it use $PORT?`), 1);
  const chrome = await Chrome.start(file);
  try {
    const visit = { address, steps: steps as Step[], folder: path.resolve(PICTURES), shown: await shownFrom(process.cwd()), print };
    return (await look(chrome, visit)) ? 0 : 1;
  } finally {
    await chrome.end();
  }
}

process.exitCode = await main(process.argv.slice(2)).catch((error: Error) => (print(error.message), 1));
