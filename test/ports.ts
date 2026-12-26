// Ports for the tests.
import { createServer, type Server } from 'node:net';

/** Below the ports that Linux and Windows give to programs by themselves, so that no other test gets it a moment later. */
const FROM = 29_000,
  COUNT = 3000,
  /** Test files run at the same time. So each one takes a block for itself, and holds its first port until it ends. */
  BLOCK = 20;

/** null: somebody has it. */
const listen = (port: number, host: string): Promise<Server | null> =>
  new Promise((done) => {
    const server = createServer();
    server.once('error', (error: NodeJS.ErrnoException) => done(error.code === 'EADDRNOTAVAIL' ? server : null)); // this PC has no such address
    server.listen(port, host, () => done(server));
  });
async function isFree(port: number): Promise<boolean> {
  for (const host of ['127.0.0.1', '::1']) {
    const server = await listen(port, host);
    if (!server) return false;
    if (server.listening) await new Promise((done) => server.close(done));
  }
  return true;
}

let block = 0,
  used = BLOCK,
  turn: Promise<unknown> = Promise.resolve();
async function next(): Promise<number> {
  for (;;) {
    if (used >= BLOCK) {
      block = FROM + BLOCK * Math.floor((Math.random() * COUNT) / BLOCK);
      const holder = await listen(block, '127.0.0.1');
      if (!holder) continue;
      holder.unref();
      used = 1;
    }
    const port = block + used++;
    if (await isFree(port)) return port;
  }
}
/** No other test gets the same one while this one runs. */
export function freePort(): Promise<number> {
  const port = turn.then(next);
  turn = port;
  return port;
}
