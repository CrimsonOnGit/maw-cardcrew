// THROWAWAY SPIKE. The encrypted link between two PCs. No certificates: both sides know the same key. The short code is only used once, to hand over a long key.
import https from 'node:https'; import { randomBytes, scryptSync } from 'node:crypto';
const TLS = { minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2', ciphers: 'ECDHE-PSK-CHACHA20-POLY1305' };
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0, 1
export const newCode = () => { const b = randomBytes(8); const c = [...b].map((x) => ABC[x % 32]).join(''); return `${c.slice(0, 4)}-${c.slice(4)}`; };
/** Slow on purpose (about 0.2 s): whoever records the first handshake cannot try out all 2^40 codes. */
export const slowKey = (code) => scryptSync(code.toUpperCase().replace(/[^A-Z2-9]/g, ''), 'cardcrew pairing 1', 32, { N: 2 ** 16, r: 8, p: 1, maxmem: 2 ** 28 });
/** keys(id) returns the key of a known PC. pairing() returns the key of the open code, or null. */
export function serve({ keys, pairing, handle, port, host = '0.0.0.0' }) {
  const s = https.createServer({ ...TLS, pskCallback: (sock, id) => { const k = id === 'pair' ? pairing() : keys(id); if (k) sock.pcId = id; return k ?? null; } }, (q, r) => {
    const parts = []; let size = 0; q.on('data', (d) => { size += d.length; if (size > 80 << 20) q.destroy(); else parts.push(d); }); q.on('end', async () => { try { const out = await handle(q.socket.pcId, q.url.slice(1), parts.length ? JSON.parse(Buffer.concat(parts)) : {}, () => r.destroyed); if (Buffer.isBuffer(out)) r.end(out); else r.end(JSON.stringify(out)); } catch (e) { r.statusCode = 500; r.end(JSON.stringify({ error: String(e.message) })); } });
  });
  s.on('tlsClientError', () => {}); return new Promise((ok) => s.listen(port, host, () => ok(s)));
}
/** One question to the main PC. wait: how long it may take in all. */
export function ask({ host, port, id, key }, what, body = {}, { bytes = false, wait = 40000, signal } = {}) {
  return new Promise((ok, no) => { const data = Buffer.from(JSON.stringify(body)); const q = https.request({ host, port, path: '/' + what, method: 'POST', headers: { 'content-length': data.length }, ...TLS, pskCallback: () => ({ psk: key, identity: id }), checkServerIdentity: () => undefined, agent: false, timeout: 5000, signal }, (r) => { const parts = []; r.on('data', (d) => parts.push(d)); r.on('error', no); r.on('end', () => { const b = Buffer.concat(parts); if (r.statusCode !== 200) return no(new Error(b.toString())); ok(bytes ? b : JSON.parse(b)); }); });
    const t = setTimeout(() => q.destroy(new Error('no answer')), wait); q.on('close', () => clearTimeout(t)); q.on('timeout', () => { if (!q.socket?.authorized && q.socket?.connecting) q.destroy(new Error('no connection')); }); q.on('error', no); q.end(data); });
}
