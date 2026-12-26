// The door: who is let in, and what a chat, the owner and a stranger get to see.
import { deepEqual, equal, match, notEqual, ok, rejects } from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Keys } from '../src/coordinator/keys.ts';
import { Live } from '../src/coordinator/live.ts';
import { Server, type ServerParts } from '../src/coordinator/server.ts';
import { askToShow, proofFrom, whoIsThere } from '../src/shared/who.ts';
import { ask, type Said, type Way } from './ask.ts';
import { DeskWorld, soon } from './desk.ts';

const PROJECT = "Zoë's game-1a2b3c4d";

class House {
  readonly d = new DeskWorld();
  keys!: Keys;
  server!: Server;
  readonly live = new Live(() => ({ cards: this.d.w.e.db.count('select count(*) from cards') }));
  readonly errors: unknown[] = [];
  /** What the owner did. */
  readonly did: unknown[] = [];
  readonly dir: string;
  constructor(dir: string) {
    this.dir = dir;
  }
  async open(more: Partial<ServerParts> = {}, port = 0): Promise<this> {
    this.keys = await Keys.open(this.dir, this.d.w.e.db);
    const { e } = this.d.w;
    this.server = await Server.open(
      {
        project: PROJECT,
        keys: this.keys,
        desk: this.d.desk,
        side: { before: async () => ({}), after: async () => {} },
        help: () => 'the commands',
        run: async (_chat, command) => `ran ${command}`,
        join: async (code) => e.join(code, '', '', this.d.now),
        owner: { note: (body) => (this.did.push(body), { ok: true }), nothing: () => undefined, broken: () => Promise.reject(new Error('disk full')) },
        live: this.live,
        pages: new Map([
          ['', { type: 'text/html; charset=utf-8', text: '<title>the page</title>' }],
          ['start.js', { type: 'text/javascript; charset=utf-8', text: 'go()' }],
        ]),
        show: async () => void this.did.push('show'),
        log: (error) => this.errors.push(error),
        ...more,
      },
      port,
    );
    return this;
  }
  ask(url: string, way?: Way): Promise<Said> {
    return ask(this.server.port, url, way);
  }
  say(command: string, key: string, more: object = {}, way: Way = {}): Promise<Said> {
    return this.ask(`/v1/${command}`, { key, body: { project: PROJECT, ...more }, ...way });
  }
  /** A new chat: its name and its key. */
  async join(): Promise<{ id: string; key: string }> {
    const { status, body } = await this.ask('/v1/join', { body: { project: PROJECT, code: this.d.w.e.newCode('crew', 'test', this.d.now) } });
    equal(status, 200);
    return body;
  }
}
const withHouse = (work: (house: House) => Promise<void>, more?: Partial<ServerParts>) => async (): Promise<void> => {
  const dir = await mkdtemp(path.join(tmpdir(), 'server é '));
  const house = await new House(dir).open(more);
  try {
    await work(house);
  } finally {
    house.d.desk.end();
    await house.server.close();
    await rm(dir, { recursive: true, force: true });
  }
};

// ---- chats ----

test(
  'a chat joins with a code, and its key lets it ask for a job',
  withHouse(async (house) => {
    const chat = await house.join();
    house.d.w.card('C1', ['a.js']);
    const { status, body } = await house.say('next', chat.key);
    deepEqual([status, body.job.kind, body.job.card, body.no], [200, 'work', 'C1', 1]);
    equal(house.d.has(chat.id), 'work C1');
  }),
);

test(
  'a wrong code lets nobody in',
  withHouse(async (house) => {
    house.d.w.e.newCode('crew', 'test', house.d.now);
    for (const code of ['ABCD-EFGH', '', undefined, 7, {}]) {
      const { status, body } = await house.ask('/v1/join', { body: { project: PROJECT, code } });
      deepEqual([status, body.ok, body.code], [200, false, 'NOT_OPEN']);
    }
    equal(house.d.w.e.db.count('select count(*) from chats'), 0);
  }),
);

test(
  'without the right key nothing happens',
  withHouse(async (house) => {
    const chat = await house.join();
    house.d.w.card('C1', ['a.js']);
    for (const key of [undefined, '', 'x', chat.id, house.keys.owner, chat.key.slice(1)]) {
      const { status, body } = await house.say('next', key as string);
      deepEqual([status, body], [401, { error: 'key' }], String(key));
    }
    const other = await house.ask('/v1/next', { body: { project: PROJECT }, headers: { authorization: chat.key } });
    equal(other.status, 401, 'the word Bearer belongs to it');
    equal(house.d.has(chat.id), '');
  }),
);

test(
  'ten wrong keys do not slow down another chat',
  withHouse(async (house) => {
    const chat = await house.join();
    house.d.w.card('C1', ['a.js']);
    const wrong = Array.from({ length: 10 }, (_, n) => house.say('next', `wrong${n}`));
    const start = performance.now();
    equal((await house.say('next', chat.key)).body.job.card, 'C1');
    ok(performance.now() - start < 500);
    deepEqual(new Set((await Promise.all(wrong)).map(({ status }) => status)), new Set([401]));
    equal((await house.say('next', chat.key)).status, 200, 'and nobody is locked out');
  }),
);

test(
  'only the name 127.0.0.1 is answered, so that no web page can reach in under a name of its own',
  withHouse(async (house) => {
    const chat = await house.join(),
      { port } = house.server;
    for (const host of [`localhost:${port}`, '127.0.0.1', `127.0.0.1:${port + 1}`, `evil.example:${port}`, `127.0.0.1:${port}.evil.example`]) {
      for (const url of ['/v1/who?n=0123456789abcdef', '/o/picture', '/v1/next', '/']) {
        const { status } = await house.ask(url, { host, key: chat.key, body: { project: PROJECT } });
        equal(status, 403, `${host} ${url}`);
      }
    }
    equal((await house.ask('/v1/who?n=0123456789abcdef', { host: `127.0.0.1:${port}` })).status, 200);
  }),
);

test(
  'a request that a web page of somebody else has sent is refused',
  withHouse(async (house) => {
    const { port } = house.server,
      n = '/v1/who?n=0123456789abcdef';
    for (const origin of ['https://evil.example', 'null', `http://localhost:${port}`]) equal((await house.ask(n, { headers: { origin } })).status, 403, origin);
    equal((await house.ask(n, { headers: { origin: `http://127.0.0.1:${port}` } })).status, 200);
  }),
);

test(
  'to a chat of another project it answers like one that is not running',
  withHouse(async (house) => {
    const chat = await house.join();
    for (const project of ['Other-00000000', '', undefined, 5]) {
      const { status, body } = await house.say('next', chat.key, { project });
      deepEqual([status, body], [503, { error: 'project' }]);
      equal((await house.ask('/v1/join', { body: { project, code: 'ABCD-EFGH' } })).status, 503);
    }
    equal((await house.say('next', 'a key of the other project', { project: 'Other-00000000' })).status, 503, 'and does not call its key wrong');
  }),
);

test(
  'the number of the last answer that the chat has read goes with every command',
  withHouse(async (house) => {
    const chat = await house.join();
    house.d.w.card('C1', ['a.js']);
    equal((await house.say('next', chat.key, { seen: 0 })).body.no, 1);
    const lost = await house.say('giveback', chat.key, { seen: 0 });
    deepEqual([lost.body.again, lost.body.notCarriedOut, lost.body.job.card], [true, 'giveback', 'C1']);
    for (const seen of ['2', -1, 1.5, null, {}]) equal((await house.say('giveback', chat.key, { seen })).body.again, true, `${seen} counts as nothing read`);
    equal(house.d.has(chat.id), 'work C1');
  }),
);

test(
  'when the connection of a waiting chat ends, nothing is dealt to it',
  withHouse(async (house) => {
    const chat = await house.join(),
      gone = new AbortController();
    house.d.waits = 5;
    const answer = house.say('next', chat.key, {}, { signal: gone.signal });
    await soon(50);
    gone.abort();
    await rejects(answer);
    await soon(50);
    house.d.w.card('C1', ['a.js']);
    house.d.w.e.pause(false, house.d.now);
    await soon(50);
    equal(house.d.has(chat.id), '');
    house.d.waits = 0.05;
    equal((await house.say('next', chat.key)).body.job.card, 'C1');
  }),
);

test(
  'whatever makes no sense is refused, and the server goes on',
  withHouse(async (house) => {
    const chat = await house.join(),
      { key } = chat;
    equal((await house.say('fly', key)).status, 404);
    equal((await house.say('constructor', key)).status, 404);
    equal((await house.ask('/v1/next', { key, body: '{ half' })).status, 400);
    for (const body of ['[]', 'null', '7', '"x"']) equal((await house.ask('/v1/next', { key, body })).status, 400, body);
    equal((await house.ask('/v1/next', { key })).status, 404, 'a command is no plain question');
    equal((await house.ask('/nothing')).status, 404);
    equal((await house.ask('//')).status, 404);
    equal((await house.ask('/v1/who/x?n=0123456789abcdef')).status, 404);
    equal((await house.ask('/v1/next/x', { key, body: { project: PROJECT } })).status, 404);
    equal((await house.ask('/v1/%E0%A4%A')).status, 404);
    equal((await house.say('next', key)).status, 200);
    deepEqual(house.errors, []);
  }),
);

test(
  'a mistake inside is no answer for the chat, but it is noted',
  withHouse(
    async (house) => {
      const chat = await house.join();
      const { status, body } = await house.say('need', chat.key);
      deepEqual([status, body], [500, { error: 'Something went wrong in MAW Cardcrew.' }]);
      match(String(house.errors[0]), /git failed/);
    },
    { side: { before: () => Promise.reject(new Error('git failed')), after: async () => {} } },
  ),
);

// ---- the owner ----

test(
  'the owner does things with a key of its own, and no key of a chat opens that door',
  withHouse(async (house) => {
    const chat = await house.join(),
      { owner } = house.keys;
    for (const key of [undefined, '', chat.key, 'x'])
      for (const [url, body] of [['/o/note', { a: 1 }], ['/o/picture'], ['/o/live'], ['/o/no-such-thing', {}]] as const)
        deepEqual([(await house.ask(url, { key, body })).status], [401], `${url} ${key}`);
    equal((await house.ask(`/o/picture?key=${owner}`)).status, 401, 'a key in the address would stay in the history of the browser');
    deepEqual(house.did, []);
    deepEqual((await house.ask('/o/note', { key: owner, body: { a: 1 } })).body, { ok: true });
    deepEqual(house.did, [{ a: 1 }]);
    deepEqual((await house.ask('/o/nothing', { key: owner, body: {} })).body, {});
    equal((await house.ask('/o/fly', { key: owner, body: {} })).status, 404);
    equal((await house.ask('/o/toString', { key: owner, body: {} })).status, 404);
    equal((await house.ask('/o/broken', { key: owner, body: {} })).status, 500);
    equal((await house.say('next', owner)).status, 401, 'and the owner is no chat');
  }),
);

test(
  'the page and its files come without a key, and allow nothing from anywhere else',
  withHouse(async (house) => {
    const { status, body, headers } = await house.ask('/');
    deepEqual([status, body, headers['content-type']], [200, '<title>the page</title>', 'text/html; charset=utf-8']);
    equal(
      headers['content-security-policy'],
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
    deepEqual([headers['referrer-policy'], headers['x-content-type-options']], ['no-referrer', 'nosniff']);
    equal((await house.ask('/start.js')).body, 'go()');
    for (const url of ['/other.js', '/start.js/', '/../package.json', '/%2e%2e/package.json', '/constructor']) equal((await house.ask(url)).status, 404, url);
    equal((await house.ask('/', { body: {} })).status, 404);
  }),
);

test(
  'a ticket signs the page in, once',
  withHouse(async (house) => {
    const ticket = house.keys.ticket(),
      signIn = (given: unknown): Promise<Said> => house.ask('/sign-in', { body: { ticket: given } });
    for (const wrong of ['', undefined, 7, `${ticket}x`, house.keys.owner]) equal((await signIn(wrong)).status, 401);
    deepEqual((await signIn(ticket)).body, { key: house.keys.owner });
    equal((await signIn(ticket)).status, 401);
    equal((await house.ask('/sign-in', { body: { ticket: house.keys.ticket() }, headers: { origin: 'https://evil.example' } })).status, 403);
  }),
);

test(
  'only somebody who can read the state folder can have the page opened, and only in the browser of the owner',
  withHouse(async (house) => {
    const { port } = house.server;
    equal(await askToShow(port, PROJECT, randomBytes(32)), false);
    deepEqual(house.did, []);
    equal(await askToShow(port, PROJECT, house.keys.proof), true);
    deepEqual(house.did, ['show']);
    const n = '0123456789abcdef',
      { proof } = (await house.ask(`/v1/who?n=${n}`)).body;
    equal((await house.ask('/v1/show', { body: { project: PROJECT, n, proof } })).status, 401, 'an answer to somebody else is no such proof');
  }),
);

test(
  'the old key of the owner fails after a new start',
  withHouse(async (house) => {
    const { port } = house.server,
      old = house.keys.owner,
      chat = await house.join();
    await house.server.close();
    await house.open({}, port);
    equal(house.server.port, port);
    equal((await house.ask('/o/picture', { key: old })).status, 401);
    equal((await house.ask('/o/picture', { key: house.keys.owner })).status, 200);
    equal((await house.say('next', chat.key)).status, 200, 'chats keep theirs');
  }),
);

/** Sends the head of a request, and then so many bytes without having said how many come. */
function send(house: House, url: string, key: string, headers: Record<string, string>, bytes: number): Promise<number | 'cut'> {
  return new Promise((done) => {
    const request = http.request(
      { host: '127.0.0.1', port: house.server.port, path: url, method: 'POST', headers: { authorization: `Bearer ${key}`, ...headers } },
      (answer) => done(answer.resume().statusCode!),
    );
    request.on('error', () => done('cut'));
    request.flushHeaders();
    if (!bytes) return;
    request.write('{"picture": "');
    request.write('x'.repeat(bytes));
    request.end('"}');
  });
}

test(
  'the owner may send pictures, but not without end, and a chat much less',
  withHouse(async (house) => {
    const { owner } = house.keys,
      chat = await house.join();
    equal((await house.ask('/o/note', { key: owner, body: { picture: 'x'.repeat(16 << 20) } })).status, 200);
    equal(house.did.length, 1);
    equal(await send(house, '/o/note', owner, { 'content-length': String(40 << 20) }, 0), 413, 'refused before it is sent');
    equal(await send(house, '/v1/next', chat.key, { 'content-length': '200000' }, 0), 413);
    equal(await send(house, '/o/note', owner, {}, 1000), 200);
    // It did not say how much would come. The server says no and hangs up at once: the sender hears whichever is faster.
    const refused = await send(house, '/o/note', owner, {}, 40 << 20);
    ok(refused === 413 || refused === 'cut', `it was answered with ${refused}`);
    equal(house.did.length, 2);
  }),
);

test(
  'only this PC gets an answer',
  withHouse(async (house) => {
    const { port } = house.server;
    // Another address that leads here too. A server that listens for the whole network would answer.
    await rejects(
      new Promise((done, fail) => http.get({ host: '127.0.0.2', port, path: '/' }, (answer) => done(answer.resume())).on('error', fail)),
      /ECONNREFUSED|ETIMEDOUT/,
    );
  }),
);

test(
  'answers are not kept anywhere and are never taken for a page',
  withHouse(async (house) => {
    const { headers } = await house.ask('/v1/who?n=0123456789abcdef');
    equal(headers['cache-control'], 'no-store');
    equal(headers['x-content-type-options'], 'nosniff');
    match(headers['content-type']!, /^application\/json/);
    equal(headers['access-control-allow-origin'], undefined);
  }),
);

// ---- the picture ----

/** Reads the live answer line by line. */
function follow(house: House): { lines: any[]; end: () => void } {
  const lines: any[] = [];
  const request = http.get(
    { host: '127.0.0.1', port: house.server.port, path: '/o/live', headers: { authorization: `Bearer ${house.keys.owner}` } },
    (answer) => {
      let text = '';
      answer.setEncoding('utf8');
      answer.on('error', () => {});
      answer.on('data', (part: string) => {
        const parts = (text + part).split('\n');
        text = parts.pop()!;
        lines.push(...parts.map((line) => JSON.parse(line)));
      });
    },
  );
  request.on('error', () => {});
  return { lines, end: () => request.destroy() };
}

test(
  'the page sees every change, and asks for the same with a plain question',
  withHouse(async (house) => {
    const page = follow(house);
    await soon(100);
    equal(page.lines.length, 1, 'the first picture comes at once');
    equal(page.lines[0].cards, 0);
    house.d.w.card('C1', ['a.js']);
    house.live.changed();
    await soon(700);
    equal(page.lines.length, 2);
    equal(page.lines[1].cards, 1);
    ok(page.lines[1].seq > page.lines[0].seq);
    const plain = await house.ask('/o/picture', { key: house.keys.owner });
    deepEqual([plain.body.cards, typeof plain.body.seq, typeof plain.body.at], [1, 'number', 'string']);
    page.end();
  }),
);

test(
  'at the end a chat that waits is cut off, so that it asks again',
  withHouse(async (house) => {
    const chat = await house.join();
    house.d.waits = 5;
    const answer = house.say('next', chat.key);
    await soon(50);
    house.d.desk.end();
    await rejects(answer, /ECONNRESET|socket hang up/);
  }),
);

test(
  'the server can close while a page looks and a chat waits',
  withHouse(async (house) => {
    const page = follow(house),
      chat = await house.join();
    house.d.waits = 5;
    const answer = house.say('next', chat.key).then(
      ({ status }) => status,
      () => 'ended',
    );
    await soon(100);
    house.d.desk.end();
    const start = performance.now();
    await house.server.close();
    ok(performance.now() - start < 1000);
    equal(await answer, 'ended');
    page.end();
  }),
);

// ---- who is there? ----

test(
  'MAW Cardcrew proves that it is the one of this project',
  withHouse(async (house) => {
    const { port } = house.server,
      key = house.keys.proof;
    equal(await whoIsThere(port, PROJECT, key), 'here');
    equal(await whoIsThere(port, 'Other-00000000', key), 'another program', 'another project');
    equal(await whoIsThere(port, PROJECT, Buffer.alloc(32)), 'another program', 'another state folder');
    for (const n of ['', '?n=', '?n=short', `?n=${'x'.repeat(500)}`]) equal((await house.ask(`/v1/who${n}`)).status, 400, n);
    const one = await house.ask('/v1/who?n=0123456789abcdef'),
      two = await house.ask('/v1/who?n=0123456789abcdee');
    equal(one.body.project, PROJECT);
    notEqual(one.body.proof, two.body.proof);
  }),
);

test(
  'a program that only knows the project id does not pass as MAW Cardcrew',
  withHouse(async (house) => {
    const fake = async (answer: (n: string, port: number) => Promise<string> | string): Promise<string> => {
      const server = http.createServer(async (request, response) => {
        const n = new URL(request.url!, 'http://x').searchParams.get('n')!;
        response.end(await answer(n, (server.address() as { port: number }).port));
      });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      const { port } = server.address() as { port: number };
      const seen = await whoIsThere(port, PROJECT, house.keys.proof, 300);
      server.closeAllConnections();
      server.close();
      return seen;
    };
    equal(await fake(() => JSON.stringify({ project: PROJECT })), 'another program');
    equal(await fake((n) => JSON.stringify({ project: PROJECT, proof: n })), 'another program');
    equal(await fake(() => '<html>'), 'another program');
    equal(await fake(() => 'null'), 'another program');
    const start = performance.now();
    equal(await fake(() => new Promise(() => {})), 'another program', 'one that never answers');
    ok(performance.now() - start < 2000);
    // It passes the question on to the real one, which runs at another port.
    const asked = async (n: string): Promise<string> => JSON.stringify((await house.ask(`/v1/who?n=${n}`)).body);
    equal(await fake(asked), 'another program');
    // Only the key makes the difference.
    equal(await fake((n, port) => JSON.stringify({ project: PROJECT, proof: proofFrom(house.keys.proof, PROJECT, port, n) })), 'here');
  }),
);

test('a program that never stops talking is not listened to for long', async () => {
  const server = http.createServer((_request, response) => {
    const more = (): void => {
      while (!response.destroyed && response.write('x'.repeat(1000)));
    };
    response.on('drain', more);
    more();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const start = performance.now();
  equal(await whoIsThere((server.address() as { port: number }).port, PROJECT, Buffer.alloc(32), 10_000), 'another program');
  ok(performance.now() - start < 2000);
  server.closeAllConnections();
  server.close();
});

test(
  'an empty port is nobody',
  withHouse(async (house) => {
    const { port } = house.server;
    await house.server.close();
    equal(await whoIsThere(port, PROJECT, house.keys.proof), 'nobody');
  }),
);

test(
  'a port that is taken is an error, not a silent wait',
  withHouse(async (house) => {
    await rejects(new House(house.dir).open({}, house.server.port), /EADDRINUSE/);
  }),
);

test('the end waits for a command that is still being carried out, also if nobody waits for its answer any more', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'crew-')),
    begun = Promise.withResolvers<void>(),
    go = Promise.withResolvers<void>();
  const house = await new House(dir).open({
    side: { before: () => (begun.resolve(), go.promise.then(() => ({}))), after: async () => {} },
  });
  try {
    const { key } = await house.join(),
      asked = house.say('submit', key).catch(() => 'cut off');
    await begun.promise;
    let ended = false;
    const end = house.server.close().then(() => (ended = true));
    equal(await asked, 'cut off');
    await soon(50);
    equal(ended, false);
    house.d.desk.end();
    go.resolve();
    await end;
    deepEqual(house.errors, []);
  } finally {
    go.resolve();
    house.d.desk.end();
    await house.server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('a command that never ends does not hold up the end for ever', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'crew-')),
    begun = Promise.withResolvers<void>();
  const house = await new House(dir).open({ side: { before: () => (begun.resolve(), new Promise(() => {})), after: async () => {} } });
  try {
    const { key } = await house.join();
    house.say('submit', key).catch(() => {});
    await begun.promise;
    equal(await Promise.race([house.server.close(100).then(() => 'ended'), soon(5000).then(() => 'still not')]), 'ended');
  } finally {
    house.d.desk.end();
    await rm(dir, { recursive: true, force: true });
  }
});
