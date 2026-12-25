// THROWAWAY SPIKE. Everything that touches files where chats work. The same class runs on the main PC and in the helper on the second PC.
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync, readdirSync, rmSync, chmodSync, appendFileSync } from 'node:fs'; import path from 'node:path'; import { inDir, inside, settings } from './vault.mjs'; import { slash } from './os.mjs'; const short = (n) => String(n).split('-')[0];
export class Place {
  constructor(root, vault, store) { this.root = root; settings(root); this.vault = vault; this.cc = path.join(root, '.cardcrew'); this.store = store; this.jobs = existsSync(store) ? JSON.parse(readFileSync(store, 'utf8')) : {}; /* one record for every card folder of a chat, by card and try; `now` names the current one of each chat */ this.jobs.now ??= {}; this.jobs.all ??= {}; }
  save_() { writeFileSync(this.store, JSON.stringify(this.jobs)); }
  /** Hidden from git, fenced off from the project around it, with the launcher inside. */
  prepare(node, tool, port) { mkdirSync(path.join(this.cc, 'notes'), { recursive: true }); mkdirSync(path.join(this.cc, 'work'), { recursive: true }); writeFileSync(path.join(this.cc, '.gitignore'), '*\n'); writeFileSync(path.join(this.cc, '.git'), 'gitdir: /nonexistent\n'); writeFileSync(path.join(this.cc, 'crew'), `#!/bin/sh\nexec "${slash(node)}" "${slash(tool)}" "$@"\n`); writeFileSync(path.join(this.cc, 'crew.cmd'), `@"${node}" "${tool}" %*\r\n`); chmodSync(path.join(this.cc, 'crew'), 0o755); writeFileSync(path.join(this.cc, 'where.json'), JSON.stringify({ root: this.root, port })); }
  note(name) { return path.join(this.cc, 'notes', `${short(name)}.md`); } planFile(name) { return path.join(this.cc, 'notes', `${short(name)}-plan.json`); }
  dir(card, t, review = false) { return path.join(this.cc, 'work', `${card}-${t}${review ? '-review' : ''}`); }
  read(f) { return existsSync(f) ? readFileSync(f, 'utf8') : ''; }
  /** Before a command goes to the main PC: collect what it needs from the files here. */
  before(cmd, name) {
    const id = this.jobs.now[name], j = this.jobs.all[id]; const out = { text: this.read(this.note(name)) };
    if (['submit', 'check', 'giveback'].includes(cmd) && j?.kind === 'work') { out.taken = this.take(j); if (!out.taken.ok && out.taken.why === 'nothing') out.root = this.rootChanged(j.allowed); }
    if (['approve', 'changes'].includes(cmd) && j?.kind === 'review') out.touched = inDir(this.dir(j.card, j.try, true), 'diff', '--name-only', 'HEAD').split('\n').filter(Boolean);
    if (cmd === 'plan') out.plan = this.read(this.planFile(name)); return out;
  }
  take(j) { const d = this.dir(j.card, j.try); return existsSync(path.join(d, '.git/crew-ready')) ? this.vault.take(d, j.start, j.main, j.allowed, j.message, j.when) : { ok: false, why: 'nothing', left: [] }; }
  rootChanged(allowed) { return inDir(this.root, 'status', '--porcelain', '--untracked-files=all').split('\n').filter(Boolean).map((l) => l.slice(3).trim()).filter((f) => inside(allowed, f)); }
  /** After the answer: make folders, prepare the note file. A folder is made once, and a note file is emptied once for each job. */
  after(name, r) {
    if (r.allowed) { const j = this.jobs.all[this.jobs.now[name]]; if (j) j.allowed = r.allowed; }
    if (r.joined) writeFileSync(this.note(r.joined), '');
    if (r.open) {
      const o = r.open, id = `${o.kind}:${o.card}:${o.try}`; const known = this.jobs.now[name] === id;
      if (o.kind === 'work') { const d = this.dir(o.card, o.try); if (this.vault.folder(d, o.start) === 'made') { mkdirSync(path.join(d, '.cardcrew'), { recursive: true }); for (const f of ['crew', 'crew.cmd', 'where.json']) writeFileSync(path.join(d, '.cardcrew', f), readFileSync(path.join(this.cc, f)), { mode: 0o755 }); appendFileSync(path.join(d, '.git/info/exclude'), '\n.cardcrew/\n'); } }
      if (o.kind === 'review') this.vault.folder(this.dir(o.card, o.try, true), o.sha);
      if (!known) { this.jobs.all[id] = { ...o, name, at: Date.now() }; this.jobs.now[name] = id; writeFileSync(this.note(name), o.form ? o.form + '\n' : ''); if (o.planText) writeFileSync(this.planFile(name), o.planText); }
    } else if (r.idle) delete this.jobs.now[name];
    this.save_();
  }
  /** How long ago each chat gave its last sign of work, in seconds. An age and not a time, because the clocks of two PCs differ. */
  ages() {
    const newest = (p) => { try { const s = statSync(p); if (!s.isDirectory()) return s.mtimeMs; return Math.max(0, ...readdirSync(p).filter((x) => x !== '.git' && x !== 'node_modules').map((x) => newest(path.join(p, x)))); } catch { return 0; } };
    return Object.entries(this.jobs.now).map(([name, id]) => { const j = this.jobs.all[id]; if (!j) return null; const at = j.kind === 'work' ? Math.max(0, ...j.allowed.map((f) => newest(path.join(this.dir(j.card, j.try), f)))) : newest(j.kind === 'plan' ? this.planFile(name) : this.note(name)); const start = j.seen ?? j.at; if (at > start) j.seen = at; return { name, kind: j.kind, card: j.card, try: j.try, age: (Date.now() - Math.max(at, j.at)) / 1000, sign: at > start }; }).filter(Boolean);
  }
  /** The work in a card folder whose chat is silent, or whose try has ended while this PC was away. */
  saved(card, t) { const j = this.jobs.all[`work:${card}:${t}`]; if (!j) return null; const x = this.take(j); return x.ok && x.sha !== j.start ? x.sha : null; }
  start(card, t) { return this.jobs.all[`work:${card}:${t}`]?.start; }
  /** Brings the project folder here up to date, only forward, and never over anything of yours. */
  update(sha) { try { if (inDir(this.root, 'rev-parse', 'HEAD') === sha || inDir(this.root, 'status', '--porcelain', '--untracked-files=no')) return false; const ref = `refs/crew/show/${process.pid}`; this.vault.g('update-ref', ref, sha); inDir(this.root, 'fetch', '-q', this.vault.dir, ref); inDir(this.root, '-c', 'core.hooksPath=/dev/null', 'merge', '-q', '--ff-only', '--no-overwrite-ignore', 'FETCH_HEAD'); return true; } catch { return false; } }
}
/** The small server that `crew` talks to, on either PC. ask(cmd, name, args) reaches the coordinator: directly on the main PC, over the link on the second. */
export function local(http, port, place, ask) {
  const turn = new Map(); // commands of one chat are answered one after the other
  return new Promise((ok) => { const s = http.createServer((q, r) => { if (q.headers.origin || q.headers.host !== `127.0.0.1:${port}`) { r.statusCode = 403; return r.end('not allowed'); } /* a web page may not speak for a chat */ let b = ''; const off = new AbortController(); r.on('close', () => { if (!r.writableEnded) off.abort(); }); q.on('data', (d) => (b += d)); q.on('end', () => {
    const { cmd, name = '', rest = [], seen = 0 } = b ? JSON.parse(b) : {}; const run = async () => { const extra = name ? place.before(cmd, name) : {}; if (off.signal.aborted) return { text: '' }; const x = await ask(cmd, name, { rest, seen, ...extra }, off.signal); place.after(x.joined ?? name, x); return { text: x.text.replaceAll('{{PROJECT}}', slash(place.root)), no: x.no }; };
    const p = (turn.get(name) ?? Promise.resolve()).then(run).catch((e) => ({ error: e })); turn.set(name, p); p.then((t) => { if (t?.error) { r.statusCode = 503; r.end(String(t.error.message)); } else { if (t.no) r.setHeader('x-no', t.no); r.end(t.text); } });
  }); }); s.listen(port, '127.0.0.1', () => ok(s)); });
}
