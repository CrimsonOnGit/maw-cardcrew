// One visit to a page: open it, do the steps, and say what there is to see.
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import type { Chrome } from './chrome.ts';
import { find, report, speed, type Found, type Report } from './in-page.ts';
import type { Step } from './steps.ts';

const TEXT = 2000,
  ERRORS = 10,
  SETTLES = 1000;

/** http://localhost:3000, localhost:3000, 3000 or a file. */
export function addressIn(word: string, cwd: string): string {
  if (/^https?:\/\//i.test(word)) return word;
  if (/^\d{2,5}$/.test(word)) return `http://localhost:${word}`;
  const file = path.resolve(cwd, word);
  return existsSync(file) ? pathToFileURL(file).href : `http://${word}`;
}

/** A server that was started in the same command needs a moment. */
export async function answers(address: string, patienceMs = 30_000): Promise<boolean> {
  if (!address.startsWith('http')) return true;
  for (const end = performance.now() + patienceMs; performance.now() < end; await sleep(150)) {
    try {
      await (await fetch(address, { signal: AbortSignal.timeout(5000) })).body?.cancel();
      return true;
    } catch {
      // not yet
    }
  }
  return false;
}

interface Visit {
  address: string;
  steps: Step[];
  /** Where the pictures go, and how that folder is called in the answer. */
  folder: string;
  shown: string;
  print: (line: string) => void;
}

const KEYS: Record<string, [number, string?]> = {
  Enter: [13, '\r'],
  Escape: [27],
  Tab: [9],
  Backspace: [8],
  Delete: [46],
  Space: [32, ' '],
  ArrowLeft: [37],
  ArrowUp: [38],
  ArrowRight: [39],
  ArrowDown: [40],
};

/** true: every step could be done and the page has no errors. */
export async function look(chrome: Chrome, { address, steps, folder, shown, print }: Visit): Promise<boolean> {
  const errors = new Map<string, number>(),
    wrong = (text: string): void => void errors.set(text, (errors.get(text) ?? 0) + 1);
  chrome.on('Runtime.exceptionThrown', ({ exceptionDetails: it }) => wrong(it.exception?.description ?? it.text));
  chrome.on('Runtime.consoleAPICalled', ({ type, args }) => {
    if (type === 'error' || type === 'assert') wrong(args.map((one: any) => one.value ?? one.description ?? one.type).join(' '));
  });
  chrome.on('Log.entryAdded', ({ entry }) => {
    // A browser asks for this one by itself, and nobody misses it.
    if (entry.level === 'error' && !/\/favicon\.ico$/.test(entry.url ?? '')) wrong(entry.text + (entry.url ? ` ${entry.url}` : ''));
  });
  chrome.on('Page.javascriptDialogOpening', ({ type, message }) => {
    print(`The page opened a window (${type}) that says: ${message}. It was accepted.`);
    void chrome.ask('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
  });
  await Promise.all(['Page.enable', 'Runtime.enable', 'Log.enable'].map((what) => chrome.ask(what)));
  const size = (width: number, height: number): Promise<unknown> =>
    chrome.ask('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await size(1280, 800);

  const inPage = async <T>(expression: string): Promise<T> => {
    const { result, exceptionDetails: bad } = await chrome.ask('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (bad) throw new Error(bad.exception?.description ?? bad.text);
    return result.value as T;
  };
  const picture = async (name: string): Promise<string> => {
    const { data } = await chrome.ask('Page.captureScreenshot', { format: 'png' });
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, `${name}.png`), Buffer.from(data, 'base64'));
    return `${shown}/${name}.png`;
  };
  const click = async (x: number, y: number): Promise<void> => {
    await chrome.ask('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (const type of ['mousePressed', 'mouseReleased']) await chrome.ask('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    await sleep(150);
  };
  /** What came of it, or null if it could not be done. */
  const carryOut = async (step: Step): Promise<{ text: string; ok?: false }> => {
    switch (step.do) {
      case 'click': {
        if (step.at) {
          await click(step.at.x, step.at.y);
          return { text: 'clicked there' };
        }
        const found = await inPage<Found | string>(find(step));
        if (typeof found === 'string') return { text: found, ok: false };
        await click(found.x, found.y);
        const but = found.covered ? `, but ${found.covered} lies on top of it and took the click` : found.disabled ? ', but it is disabled' : '';
        return { text: `clicked ${found.is} at ${found.x},${found.y}${but}`, ...(but ? { ok: false as const } : {}) };
      }
      case 'type':
        await chrome.ask('Input.insertText', { text: step.what });
        return { text: 'typed' };
      case 'key': {
        const [code, text] = KEYS[step.what] ?? [step.what.toUpperCase().charCodeAt(0), step.what.length === 1 ? step.what : undefined],
          key = step.what === 'Space' ? ' ' : step.what,
          about = { key, code: step.what.length === 1 && /[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : step.what, windowsVirtualKeyCode: code };
        await chrome.ask('Input.dispatchKeyEvent', { type: 'keyDown', ...about, ...(text ? { text } : {}) });
        await chrome.ask('Input.dispatchKeyEvent', { type: 'keyUp', ...about });
        await sleep(100);
        return { text: 'pressed' };
      }
      case 'wait':
        await sleep(step.seconds * 1000);
        return { text: 'waited' };
      case 'size':
        await size(step.width, step.height);
        await sleep(300);
        return { text: 'the window has this size now' };
      case 'js': {
        const value = await inPage<unknown>(step.what);
        return { text: value === undefined ? 'it gives nothing' : JSON.stringify(value).slice(0, TEXT) };
      }
      case 'picture':
        return { text: await picture(step.name) };
    }
  };

  const loaded = new Promise<void>((done) => chrome.on('Page.loadEventFired', () => done()));
  const { errorText } = await chrome.ask('Page.navigate', { url: address });
  if (errorText) {
    print(`${address} could not be opened: ${errorText}`);
    return false;
  }
  await Promise.race([loaded, sleep(20_000, undefined, { ref: false })]);
  await sleep(SETTLES);

  let good = true;
  for (const [n, step] of steps.entries()) {
    const said = await carryOut(step).catch((error: Error) => ({ text: `it failed: ${error.message}`, ok: false as const }));
    print(`${n + 1}. ${nameOf(step)}: ${said.text}`);
    if (said.ok !== false) continue;
    good = false;
    if (n + 1 < steps.length) print('The steps behind it were left out.');
    break;
  }

  const { title, text, faults } = await inPage<Report>(report),
    drawn = await inPage<number | null>(speed);
  print(`\nPicture at the end: ${await picture('end')}   Open it and look at it.`);
  print(`Title: ${title || '(none)'}`);
  if (drawn !== null) print(`It draws ${drawn} pictures a second.`);
  print(text ? `Text on the page:\n${text.length > TEXT ? `${text.slice(0, TEXT).toWellFormed()} ...` : text}` : 'There is no text on the page.');
  print(
    faults.length
      ? `\nThis looks wrong at this size of the window:\n${faults.map((line) => `- ${line}`).join('\n')}`
      : '\nNothing is cut off or covered at this size of the window.',
  );
  const list = [...errors].slice(0, ERRORS).map(([what, times]) => `- ${what}${times > 1 ? ` (${times} times)` : ''}`);
  print(list.length ? `\nErrors in the browser:\n${list.join('\n')}` : 'No errors in the browser.');
  return good && !list.length;
}

function nameOf(step: Step): string {
  switch (step.do) {
    case 'click':
      return `click ${step.at ? `${step.at.x},${step.at.y}` : (step.selector ?? step.text)}`;
    case 'wait':
      return `wait ${step.seconds}`;
    case 'size':
      return `size ${step.width}x${step.height}`;
    case 'picture':
      return `picture ${step.name}`;
    default:
      return `${step.do} ${step.what}`;
  }
}
