// Ports for the tests.
import { createServer } from 'node:net';

/** Below the ports that Linux and Windows give to programs by themselves, so that no other test gets it a moment later. */
const FROM = 29_000,
  COUNT = 3000;

export async function freePort(): Promise<number> {
  for (;;) {
    const port = FROM + Math.floor(Math.random() * COUNT),
      server = createServer(),
      free = await new Promise<boolean>((done) => {
        server.once('error', () => done(false)).listen(port, '127.0.0.1', () => server.close(() => done(true)));
      });
    if (free) return port;
  }
}
