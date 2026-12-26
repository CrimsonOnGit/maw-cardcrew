// The door. Chats come with their key to /v1/, the owner's page with its own to /o/. It listens on this PC only.
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { isProof, proofFrom, proofToShow } from '../shared/who.ts';
import type { Desk, Side } from './desk.ts';
import type { Keys } from './keys.ts';
import type { Live } from './live.ts';
import { SAFE, type Page, type Pages } from './pages.ts';

type Fields = Record<string, unknown>;

export interface ServerParts {
  /** The id of the project. Chats of another one are sent away. */
  project: string;
  keys: Keys;
  desk: Pick<Desk, 'knows' | 'carryOut'>;
  side: Side;
  /** mark: what the app of the chat says about its session, or ''. */
  join: (code: string, mark: string) => Promise<object>;
  /** The list of commands, and the job of this chat. */
  help: (chat: string) => string;
  /** Runs a command in the folder of this chat. null: nobody hears the answer any more. */
  run: (chat: string, command: string, gone: AbortSignal) => Promise<string | null>;
  /** What the buttons of the page do. */
  owner: Record<string, (body: Fields) => unknown>;
  live: Live;
  pages: Pages;
  /** Opens the page in the browser. */
  show: () => Promise<void>;
  log: (error: unknown) => void;
}

/** So much may a request hold. The owner may send pictures with a report. */
const CHAT_LIMIT = 64 << 10,
  OWNER_LIMIT = 25 << 20;

/** An answer that is no success. */
class No extends Error {
  readonly status: number;
  constructor(status: number, why: string) {
    super(why);
    this.status = status;
  }
}

/** For so long the end waits for commands that are being carried out. */
const PATIENCE = 10_000;

export class Server {
  readonly #parts: ServerParts;
  readonly #http: http.Server;
  /** Requests that are still being carried out, also those that nobody waits for any more. */
  readonly #busy = new Set<Promise<void>>();

  private constructor(parts: ServerParts) {
    this.#parts = parts;
    this.#http = http.createServer((request, response) => {
      const answer = this.#answer(request, response).finally(() => this.#busy.delete(answer));
      this.#busy.add(answer);
    });
  }
  /** port: 0 for any free one. */
  static async open(parts: ServerParts, port: number): Promise<Server> {
    const server = new Server(parts);
    await new Promise<void>((done, fail) => {
      server.#http.once('error', fail);
      server.#http.listen(port, '127.0.0.1', done);
    });
    return server;
  }
  get port(): number {
    return (this.#http.address() as AddressInfo).port;
  }
  /** Every answer that is on its way is written first. Nobody may be waiting for a job. */
  async finish(): Promise<void> {
    await Promise.all(this.#busy);
  }
  /** Whoever is still waiting for an answer is cut off, and asks again later. Comes when nothing of it goes on any more, or after so many milliseconds. */
  async close(patience = PATIENCE): Promise<void> {
    await new Promise((done) => {
      this.#http.close(done);
      this.#http.closeAllConnections();
    });
    const over = new AbortController();
    await Promise.race([Promise.all(this.#busy), sleep(patience, undefined, { signal: over.signal }).catch(() => {})]);
    over.abort();
  }

  async #answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    response.setHeader('cache-control', 'no-store');
    response.setHeader('x-content-type-options', 'nosniff');
    response.on('error', () => {});
    try {
      const page = this.#page(request),
        answer = page ? undefined : await this.#route(request, response);
      if (page) response.writeHead(200, { ...SAFE, 'content-type': page.type }).end(page.text);
      else if (answer !== undefined) send(response, 200, answer);
    } catch (error) {
      if (error instanceof No) return send(response, error.status, { error: error.message });
      this.#parts.log(error);
      send(response, 500, { error: 'Something went wrong in MAW Cardcrew.' });
    }
  }

  /** A web page can send its visitors' browsers here, under a name of its own that leads to this PC. */
  #mayCome({ headers: { host, origin } }: IncomingMessage): void {
    const here = `127.0.0.1:${this.port}`;
    if (host !== here || (origin !== undefined && origin !== `http://${here}`)) throw new No(403, 'address');
  }
  #page(request: IncomingMessage): Page | undefined {
    this.#mayCome(request);
    return request.method === 'GET' ? this.#parts.pages.get(request.url!.split('?', 1)[0]!.slice(1)) : undefined;
  }

  /** undefined: the answer is on its way already, or nobody waits for it. */
  async #route(request: IncomingMessage, response: ServerResponse): Promise<object | string | undefined> {
    const [path = '', query] = request.url!.split('?', 2),
      [, door, first = '', ...rest] = path.split('/'),
      name = door === 'o' ? [first, ...rest].join('/') : first,
      what = `${request.method} ${door}`;
    if (what === 'POST sign-in' && !first) return this.#signIn(request);
    if (rest.length && door !== 'o') throw new No(404, 'nothing here');
    if (what === 'GET v1' && name === 'who') return this.#who(new URLSearchParams(query).get('n') ?? '');
    if (what === 'POST v1') return this.#chat(name, request, response);
    if (door === 'o') {
      if (!this.#parts.keys.isOwner(keyIn(request))) throw new No(401, 'key');
      if (what === 'GET o' && name === 'picture') return this.#parts.live.picture();
      if (what === 'GET o' && name === 'live') return void this.#follow(response);
      if (what === 'POST o') return this.#owner(name, request);
    }
    throw new No(404, 'nothing here');
  }

  async #signIn(request: IncomingMessage): Promise<object> {
    const { keys } = this.#parts,
      { ticket } = await read(request, CHAT_LIMIT);
    if (!keys.trade(text(ticket))) throw new No(401, 'ticket');
    return { key: keys.owner };
  }
  async #show({ n, proof }: Fields): Promise<object> {
    const { project, keys, show } = this.#parts;
    if (!isProof(text(proof), proofToShow(keys.proof, project, this.port, text(n)))) throw new No(401, 'proof');
    await show();
    return { ok: true };
  }

  #who(n: string): object {
    if (!/^[\w-]{16,128}$/.test(n)) throw new No(400, 'n');
    const { project, keys } = this.#parts;
    return { project, proof: proofFrom(keys.proof, project, this.port, n) };
  }

  async #chat(command: string, request: IncomingMessage, response: ServerResponse): Promise<object | undefined> {
    const { project, keys, desk, side, join, help, run } = this.#parts,
      body = await read(request, CHAT_LIMIT);
    if (body.project !== project) throw new No(503, 'project');
    if (command === 'show') return this.#show(body);
    if (command === 'join') return join(text(body.code), text(body.mark));
    const chat = keys.chat(keyIn(request));
    if (!chat) throw new No(401, 'key');
    if (command === 'help') return { text: help(chat.id) };
    if (command !== 'run' && !desk.knows(command)) throw new No(404, 'nothing here');
    const gone = new AbortController();
    response.on('close', () => response.writableEnded || gone.abort());
    if (response.destroyed) gone.abort();
    if (command === 'run') {
      const answer = await run(chat.id, text(body.command), gone.signal);
      if (answer !== null) return { text: answer };
      response.destroy();
      return undefined;
    }
    const seen = Number.isSafeInteger(body.seen) ? (body.seen as number) : 0;
    // Everything else that a command needs lies in the folders of the chat.
    const asked: Side = {
      before: async (...what) => ({ ...(await side.before(...what)), ...(typeof body.path === 'string' ? { path: body.path } : {}) }),
      after: (...what) => side.after(...what),
    };
    const reply = await desk.carryOut(command, chat.id, seen, asked, gone.signal);
    if (reply) return reply;
    response.destroy();
    return undefined;
  }

  async #owner(name: string, request: IncomingMessage): Promise<object> {
    const { owner } = this.#parts;
    if (!Object.hasOwn(owner, name)) throw new No(404, 'nothing here');
    return ((await owner[name]!(await read(request, OWNER_LIMIT))) as object | undefined) ?? {};
  }
  #follow(response: ServerResponse): void {
    response.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8' });
    this.#parts.live.follow(response);
  }
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const keyIn = (request: IncomingMessage): string => /^Bearer (\S+)$/.exec(request.headers.authorization ?? '')?.[1] ?? '';

function send(response: ServerResponse, status: number, answer: object | string): void {
  if (response.destroyed || response.headersSent) return void response.destroy();
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...(status === 413 ? { connection: 'close' } : {}) });
  response.end(typeof answer === 'string' ? answer : JSON.stringify(answer));
}

async function read(request: IncomingMessage, limit: number): Promise<Fields> {
  const parts: Buffer[] = [];
  let size = 0;
  if (Number(request.headers['content-length']) > limit) throw new No(413, 'too large');
  for await (const part of request as AsyncIterable<Buffer>) {
    if ((size += part.length) > limit) throw new No(413, 'too large');
    parts.push(part);
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}');
  } catch {
    throw new No(400, 'not JSON');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new No(400, 'not JSON');
  return body as Fields;
}
