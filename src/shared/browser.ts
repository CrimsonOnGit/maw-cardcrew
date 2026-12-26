// Opens an address in the browser that this account uses.
import { spawn } from 'node:child_process';

export function openInBrowser(address: string): Promise<void> {
  const [program, ...args] = process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', address] : ['xdg-open', address];
  return new Promise((done, fail) => {
    const child = spawn(program!, args, { stdio: 'ignore', detached: true });
    child.once('error', fail);
    child.once('spawn', () => {
      child.unref();
      done();
    });
  });
}
