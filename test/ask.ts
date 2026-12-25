// Plain questions over HTTP, with everything that a program could get wrong. For the tests.
import http from 'node:http';

export interface Said {
  status: number;
  body: any;
  headers: http.IncomingHttpHeaders;
}
export interface Way {
  key?: string;
  body?: unknown;
  /** Instead of the right one. */
  host?: string;
  headers?: Record<string, string>;
  method?: string;
  signal?: AbortSignal;
  agent?: http.Agent;
}
export function ask(
  port: number,
  url: string,
  { key, body, host, headers = {}, method = body === undefined ? 'GET' : 'POST', signal, agent }: Way = {},
): Promise<Said> {
  return new Promise((done, fail) => {
    const all = { ...(key === undefined ? {} : { authorization: `Bearer ${key}` }), ...(host === undefined ? {} : { host }), ...headers };
    const request = http.request({ host: '127.0.0.1', port, path: url, method, headers: all, signal, agent }, (answer) => {
      let text = '';
      answer.setEncoding('utf8');
      answer.on('data', (part) => (text += part));
      answer.on('error', fail);
      answer.on('end', () => {
        let read: unknown = text;
        try {
          read = JSON.parse(text);
        } catch {
          // it stays text
        }
        done({ status: answer.statusCode!, body: read, headers: answer.headers });
      });
    });
    request.on('error', fail);
    request.end(body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
  });
}
