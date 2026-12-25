// Is the program that answers at this port the MAW Cardcrew of this project? Any other program could sit there, and it could know the name of the project too.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';

/** The port belongs to it. Otherwise a program could pass the question on to the real one and hand back its answer. */
export const proofFrom = (key: Buffer, project: string, port: number, n: string): string =>
  createHmac('sha256', key)
    .update(JSON.stringify([project, port, n]))
    .digest('hex');

/** For how long an answer may take, in milliseconds. */
const PATIENCE = 3000;

export function whoIsThere(port: number, project: string, key: Buffer, patience = PATIENCE): Promise<'here' | 'nobody' | 'another program'> {
  const n = randomBytes(16).toString('hex'),
    right = Buffer.from(proofFrom(key, project, port, n));
  return new Promise((done) => {
    const signal = AbortSignal.timeout(patience);
    const request = http.get({ host: '127.0.0.1', port, path: `/v1/who?n=${n}`, agent: false, signal }, (answer) => {
      let text = '';
      answer.setEncoding('utf8');
      answer.on('error', () => done('another program'));
      answer.on('data', (part: string) => {
        text += part;
        if (text.length > 10_000) request.destroy();
      });
      answer.on('end', () => {
        const given = Buffer.from(proofIn(text));
        done(given.length === right.length && timingSafeEqual(given, right) ? 'here' : 'another program');
      });
    });
    request.on('error', (error: NodeJS.ErrnoException) => done(error.code === 'ECONNREFUSED' ? 'nobody' : 'another program'));
  });
}
function proofIn(text: string): string {
  try {
    return String((JSON.parse(text) as { proof?: unknown }).proof);
  } catch {
    return '';
  }
}
