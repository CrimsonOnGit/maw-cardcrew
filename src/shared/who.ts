// Is the program that answers at this port the MAW Cardcrew of this project? Any other program could sit there, and it could know the name of the project too.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';

/** The port belongs to it. Otherwise a program could pass the question on to the real one and hand back its answer. */
export const proofFrom = (key: Buffer, project: string, port: number, n: string): string =>
  createHmac('sha256', key)
    .update(JSON.stringify([project, port, n]))
    .digest('hex');

/** That the page may be opened. No answer to the question who is there can serve as this one. */
export const proofToShow = (key: Buffer, project: string, port: number, n: string): string => proofFrom(key, project, port, `show ${n}`);
export const isProof = (given: string, right: string): boolean => {
  const [one, two] = [Buffer.from(given), Buffer.from(right)];
  return one.length === two.length && timingSafeEqual(one, two);
};

/** For how long an answer may take, in milliseconds. Whoever gives up too early on a slow PC takes the crew for another program. */
const PATIENCE = 10_000;

export function whoIsThere(port: number, project: string, key: Buffer, patience = PATIENCE): Promise<'here' | 'nobody' | 'another program'> {
  const n = randomBytes(16).toString('hex'),
    right = proofFrom(key, project, port, n);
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
        done(isProof(proofIn(text), right) ? 'here' : 'another program');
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

/** Asks the running crew to open its page again. It does that itself, because the key of the owner never leaves it. */
export async function askToShow(port: number, project: string, key: Buffer): Promise<boolean> {
  const n = randomBytes(16).toString('hex'),
    body = JSON.stringify({ project, n, proof: proofToShow(key, project, port, n) });
  const answer = await fetch(`http://127.0.0.1:${port}/v1/show`, { method: 'POST', body, signal: AbortSignal.timeout(PATIENCE) }).catch(() => null);
  return !!answer?.ok;
}
