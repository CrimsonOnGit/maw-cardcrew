// THROWAWAY MODEL of the planned card rules, version 6: no hand-out chats, chats on two PCs, the prototype is tried before the next stage. It checks the rules; it is not product code.
import { DatabaseSync } from 'node:sqlite';

export type Job =
  | { kind: 'work'; card: string; try: number; from: string | null }
  | { kind: 'review'; card: string; try: number; sha: string }
  | { kind: 'wait'; why: string }
  | { kind: 'plan'; about: string }
  | { kind: 'checking'; card: string; try: number }
  | { kind: 'park' }
  | { kind: 'done' };
export type Res = { ok: true; note?: string } | { ok: false; code: string };

/** One spelling for every path: forward slashes, no ./ or .., one Unicode form, lower case. '' means the whole project. */
export function fold(p: string): string {
  const out: string[] = [];
  for (const s of p.replace(/\\/g, '/').normalize('NFC').toLowerCase().split('/')) {
    if (s === '' || s === '.') continue;
    if (s === '..') { if (!out.length) throw new Error('path leaves the project'); out.pop(); continue; }
    out.push(s);
  }
  return out.join('/');
}
/** Two paths clash when they are the same, or one is inside the other. */
export function clash(a: string, b: string): boolean {
  const x = fold(a), y = fold(b);
  return x === y || x === '' || y === '' || x.startsWith(y + '/') || y.startsWith(x + '/');
}

export const CFG = { quiet: 20 * 60, online: 30 * 60, patience: 15 * 60, maxFails: 3, maxExtra: 3, asleep: 90, maxBad: 5, listening: 120, parkAfter: 15 * 60, slow: 2 * 3600, maxLost: 3, pcAway: 120 };

const SCHEMA = `
create table if not exists cards(id text primary key, ord real not null, state text not null default 'ready', try integer not null default 0, fails integer not null default 0,
  sha text, approver text, resume text, extra integer not null default 0, waiting_since integer, back_why text, deps text not null, writes text not null, relies text not null, replaced_by text, merge_fails integer not null default 0, repair integer not null default 0, own integer not null default 0, held integer not null default 0, click integer not null default 0, goal integer);
create table if not exists proposal(id integer primary key check(id=1), body text not null, about text not null default '', fault integer not null default 0);
create table if not exists locks(card text not null, kind text not null, path text not null, primary key(card,kind,path));
create table if not exists jobs(card text primary key, agent text not null unique, kind text not null, try integer not null, last integer not null, checking integer not null default 0, bad integer not null default 0, about text not null default '', sha text not null default '', since integer not null default 0);
create table if not exists agents(id text primary key, can_review integer not null, seen integer not null, gone integer not null default 0, role text not null default 'crew', idle integer not null default 0, parked integer not null default 0, tell text not null default '', lost integer not null default 0, pc text not null default '');
create table if not exists pcs(id text primary key, seen integer not null);
create table if not exists wishes(id integer primary key autoincrement, kind text not null, state text not null default 'open', goal integer);
create table if not exists later(goal integer not null, n integer not null, text text not null, primary key(goal,n));
create table if not exists tried(goal integer primary key);
create table if not exists touched(card text not null, agent text not null, kept integer not null default 0, primary key(card,agent));
create table if not exists declined(card text not null, agent text not null, kind text not null, try integer not null, primary key(card,agent,kind,try));
create table if not exists tries(card text not null, try integer not null, agent text not null, sha text not null, primary key(card,try));
create table if not exists saved(n integer primary key autoincrement, card text not null, try integer not null, agent text not null, sha text not null, why text not null);
create table if not exists dealt(n integer primary key autoincrement, card text not null, try integer not null, agent text not null, kind text not null);
create table if not exists line(id integer primary key autoincrement, card text not null, try integer not null, sha text not null, candidate text, base text, state text not null);
create table if not exists meta(key text primary key, value integer not null);
create table if not exists events(seq integer primary key autoincrement, at integer not null, type text not null, card text, agent text);
`;

export class Engine {
  db: DatabaseSync;
  constructor(file: string) { this.db = new DatabaseSync(file); this.db.exec(`pragma journal_mode=wal; pragma synchronous=${process.env.SYNC ?? 'full'}; pragma busy_timeout=5000;`); this.db.exec(SCHEMA); }
  close() { this.db.close(); }
  private kept = new Map<string, any>(); private p(q: string) { let s = this.kept.get(q); if (!s) this.kept.set(q, (s = this.db.prepare(q))); return s; }
  all(q: string, ...a: any[]): any[] { return this.p(q).all(...a) as any[]; }
  one(q: string, ...a: any[]): any { return this.p(q).get(...a) as any; }
  run(q: string, ...a: any[]) { return this.p(q).run(...a); }
  ev(now: number, type: string, card: string | null, agent: string | null) { this.run('insert into events(at,type,card,agent) values(?,?,?,?)', now, type, card, agent); }
  /** Every public method runs in one transaction and first notices whether the PC was asleep. */
  tx<T>(now: number, f: () => T): T {
    this.db.exec('begin immediate');
    try {
      const last = this.one("select value v from meta where key='tick'")?.v ?? now; const gap = now - last;
      if (gap > CFG.asleep) { this.run('update jobs set last=last+?, since=since+?', gap, gap); this.run('update agents set idle=idle+? where idle>0', gap); this.run('update agents set seen=seen+?', gap); this.run('update cards set waiting_since=waiting_since+? where waiting_since is not null', gap); this.run('update pcs set seen=seen+?', gap); }
      this.run("insert into meta values('tick',?) on conflict(key) do update set value=excluded.value", now);
      const r = f(); this.db.exec('commit'); return r;
    } catch (e) { this.db.exec('rollback'); throw e; }
  }
  /** Called every minute by the coordinator while it is awake. */
  tick(now: number) { this.tx(now, () => {}); }

  addCard(id: string, writes: string[], deps: string[] = [], relies: string[] = [], ord = 0) { this.run('insert into cards(id,ord,deps,writes,relies) values(?,?,?,?,?)', id, ord, JSON.stringify(deps), JSON.stringify(writes), JSON.stringify(relies)); }
  addAgent(id: string, canReview: boolean, now = 0, role = 'crew', pc = '') { this.run('insert or ignore into agents(id,can_review,seen,role,pc) values(?,?,?,?,?)', id, canReview ? 1 : 0, now, role, pc); }
  /** The helper on another PC reports about once a minute. Without a report for two minutes that PC is away, and with it its chats. */
  pcSeen(pc: string, now: number) { this.tx(now, () => { const gap = now - (this.one('select seen s from pcs where id=? and seen<?', pc, now - CFG.pcAway)?.s ?? now); if (gap) { this.run('update agents set idle=min(?,idle+?) where pc=? and idle>0', now, gap, pc); this.run('update jobs set last=min(?,last+?) where agent in (select id from agents where pc=?)', now, gap, pc); } /* it was away, asleep or cut off. That time does not count against its chats, just like the sleep of the main PC */ this.run('insert into pcs values(?,?) on conflict(id) do update set seen=excluded.seen', pc, now); }); }
  pcsAway(now: number): string[] { return this.all("select id from pcs where seen<?", now - CFG.pcAway).map((x) => x.id); }
  /** The owner wants something new ('goal') or says that a feature does not work ('feature'). goal: which goal that feature belongs to. */
  wish(kind: string, now: number, goal: number | null = null): number { return this.tx(now, () => { this.run('insert into wishes(kind,goal) values(?,?)', kind, goal); return this.one('select max(id) n from wishes').n as number; }); }
  /** The owner has tried the prototype, the first stage of a goal, and it works. If something does not work, that is a wish of the kind 'feature'. */
  triedIt(goal: number, now: number) { this.tx(now, () => this.run('insert or ignore into tried values(?)', goal)); }
  /** The owner lets the next stage of a goal be planned. Allowed at any time. The board offers it after the prototype has been tried, and later as soon as no more cards are left than there are chats. */
  nextStage(goal: number, now: number): Res { return this.tx(now, () => { if (!this.one('select 1 x from later where goal=?', goal) || this.one("select 1 x from wishes where kind='stage' and state='open' and goal=?", goal)) return { ok: false, code: 'NOT_OPEN' }; this.run("insert into wishes(kind,goal) values('stage',?)", goal); return { ok: true }; }); }
  /** The owner has enough: one line of what comes later, or all of it, is taken off the list. Not while that stage is being planned. */
  dropLater(goal: number, n: number | null, now: number): Res { return this.tx(now, () => { if (this.one("select 1 x from wishes where kind='stage' and state='open' and goal=?", goal)) return { ok: false, code: 'NOT_OPEN' }; const list = this.laterOf(goal); if (!list.length) return { ok: false, code: 'NOT_OPEN' }; this.run('delete from later where goal=?', goal); if (n !== null) list.filter((_, i) => i !== n).forEach((t, i) => this.run('insert into later values(?,?,?)', goal, i, t)); return { ok: true }; }); }
  /** The goal that a planning job belongs to: a goal, one of its stages, or a feature of it. */
  private goalOf(about: string): number | null { if (!about.startsWith('wish:')) return null; const w = this.one('select * from wishes where id=?', Number(about.slice(5))); return !w ? null : w.kind === 'goal' ? w.id : w.goal; }
  laterOf(goal: number): string[] { return this.all('select text t from later where goal=? order by n', goal).map((x) => x.t); }
  /** Only a plan for a goal or for one of its stages changes what comes later. A repair, a fault or a stopped card leaves it alone. */
  private setLater(about: string, list: string[] | null | undefined) { if (!about.startsWith('wish:')) return; const w = this.one('select * from wishes where id=?', Number(about.slice(5))); if (!w || !['goal', 'stage'].includes(w.kind)) return; const goal = w.kind === 'goal' ? w.id : w.goal; const rest = list ?? (w.kind === 'stage' ? this.laterOf(goal).slice(1) : []); this.run('delete from later where goal=?', goal); rest.forEach((t, n) => this.run('insert into later values(?,?,?)', goal, n, t)); }
  leave(id: string, now: number) { this.tx(now, () => this.run('update agents set gone=1 where id=?', id)); }

  private flag(k: string): boolean { return !!this.one('select value v from meta where key=?', k)?.v; }
  private count(k: string): number { return this.one('select value v from meta where key=?', k)?.v ?? 0; }
  /** Which breakage of main is this? 0 while it is fine. A plan is a repair only for the breakage it was written for. */
  private fault(): number { return this.flag('broken') ? this.count('faults') : 0; }
  private setFlag(k: string, v: number) { this.run('insert into meta values(?,?) on conflict(key) do update set value=excluded.value', k, v); }
  pause(on: boolean, now: number) { this.tx(now, () => this.setFlag('paused', on ? 1 : 0)); }

  // ---- small questions ----
  /** Counts as here: has a job, or ran a command in the last 30 minutes and was not told to stop. A chat without a job on a PC that is away does not count. */
  private online(now: number): any[] { return this.all(`select * from agents where gone=0 and (id in (select agent from jobs) or (parked=0 and seen>=? and ${this.near}))`, now - CFG.online, now - CFG.pcAway); }
  private near = "(pc='' or pc in (select id from pcs where seen>=?))";
  /** For the question who may still review a card, a chat that was told to stop counts too: the owner can wake it with one word. */
  private here(now: number): any[] { return this.all(`select * from agents where gone=0 and (id in (select agent from jobs) or ((parked=1 or seen>=?) and ${this.near}))`, now - CFG.online, now - CFG.pcAway); }
  /** Will ask again by itself: has a job, or asked within the last two minutes and was not told to stop. */
  private listening(o: any, now: number): boolean { return !o.gone && (!!this.one('select 1 x from jobs where agent=?', o.id) || (!o.parked && o.seen >= now - CFG.listening)); }
  /** What a planner should do next, or null. */
  private planWork(): string | null {
    if (this.one('select 1 x from proposal') || this.one("select 1 x from jobs where card='PLAN'")) return null;
    if (this.flag('broken') && !this.flag('note') && !this.one("select 1 x from cards where repair=1 and own=0 and state not in ('done','replaced')")) return 'repair';
    const c = this.one("select id from cards where state='stopped' and held=0 order by ord limit 1"); if (c) return c.id; const w = this.one("select id from wishes where state='open' order by kind, id limit 1"); return w ? `wish:${w.id}` : null;
  }
  /** This planner gave this plan job back, and the owner has not changed anything since. */
  private wontPlan(about: string, agent: string) { return !!this.one("select 1 x from declined where card=? and agent=? and kind='plan'", `PLAN:${about}`, agent); }
  /** Sending this chat home would leave an open card without anybody who may review it. */
  private lastReviewer(agent: string, on: any[]): boolean { const me = on.find((o) => o.id === agent); if (!me) return false; return this.all("select * from cards where state in ('working','review')").some((c) => this.mayReview(c, me) && !on.some((o) => o.id !== agent && this.mayReview(c, o))); }
  private touched(card: string, agent: string) { return !!this.one('select 1 x from touched where card=? and agent=?', card, agent); }
  private refusedWork(card: string, agent: string) { return !!this.one("select 1 x from declined where card=? and agent=? and kind='work'", card, agent); }
  private mayReview(c: any, a: any) { return a.can_review === 1 && !this.touched(c.id, a.id) && !this.one("select 1 x from declined where card=? and agent=? and kind='review' and try=?", c.id, a.id, c.try); }
  private free(c: any, locks: any[] = this.all('select * from locks')): boolean {
    const w: string[] = JSON.parse(c.writes), r: string[] = JSON.parse(c.relies);
    for (const l of locks) { if (l.card === c.id) continue; if (w.some((p) => clash(p, l.path))) return false; if (l.kind === 'write' && r.some((p) => clash(p, l.path))) return false; }
    return true;
  }
  private wants(a: any, b: any): boolean {
    const aw: string[] = JSON.parse(a.writes), ar: string[] = JSON.parse(a.relies), bw: string[] = JSON.parse(b.writes), br: string[] = JSON.parse(b.relies);
    return aw.some((p) => [...bw, ...br].some((q) => clash(p, q))) || ar.some((p) => bw.some((q) => clash(p, q)));
  }
  private lock(c: any) { for (const p of new Set((JSON.parse(c.writes) as string[]).map(fold))) this.run('insert or ignore into locks values(?,?,?)', c.id, 'write', p); for (const p of new Set((JSON.parse(c.relies) as string[]).map(fold))) this.run('insert or ignore into locks values(?,?,?)', c.id, 'steady', p); }
  /** The only place that releases locks. */
  private unlock(card: string) { this.run('delete from locks where card=?', card); }
  private depsDone(c: any, done: Set<string>) { return (JSON.parse(c.deps) as string[]).every((d) => done.has(d)); }
  private doneSet() { return new Set(this.all("select id from cards where state='done'").map((r) => r.id)); }

  /** Keep the last possible reviewer free: a chat that never touched the card leaves it to one that did, if there is one that has not refused it. */
  private guard(c: any, agent: string, on: any[]): boolean {
    if (this.touched(c.id, agent)) return true; // it may not review this card anyway
    const others = on.filter((o) => o.id !== agent);
    if (others.some((o) => o.can_review === 1 && !this.touched(c.id, o.id))) return true;
    return !others.some((o) => this.touched(c.id, o.id) && !this.refusedWork(c.id, o.id));
  }
  private backlog(on: any[]): boolean { const n = this.one("select count(*) n from cards where state='review' and click=0 and id not in (select card from jobs)").n; return n >= 2 * on.filter((o) => o.can_review).length + 1; }

  /** One call for every need. The same answer when repeated. */
  /** The next job, and what this chat has not been told yet (the end of a check). Told once. */
  next(agent: string, now: number): Job & { told?: string } {
    return this.tx(now, () => { const t = this.one('select tell x from agents where id=?', agent)?.x as string; if (t) this.run("update agents set tell='' where id=?", agent); const j = this.answer(agent, now); return t ? { ...j, told: t } : j; });
  }
  private tell(agent: string, text: string) { this.run("update agents set tell=trim(tell||' '||?) where id=?", text, agent); }
  private untell(agent: string, text: string) { const t = (this.one('select tell x from agents where id=?', agent)?.x ?? '').split(' ').filter((x: string) => x && x !== text).join(' '); this.run('update agents set tell=? where id=?', t, agent); }
  private answer(agent: string, now: number): Job {
    return (() => {
      const a = this.one('select * from agents where id=?', agent); if (!a) return { kind: 'wait', why: 'unknown' };
      this.run('update agents set seen=?, gone=0, parked=0 where id=?', now, agent);
      const idle = (why: string): Job => { /* since when it waits for a job; how often it asks meanwhile does not matter */ if (!a.idle) this.run('update agents set idle=? where id=?', now, agent); if (!a.idle || now - a.idle < CFG.parkAfter || this.lastReviewer(agent, this.online(now))) return { kind: 'wait', why }; this.run('update agents set idle=0, parked=1 where id=?', agent); return { kind: 'park' }; };
      const mine = this.one('select * from jobs where agent=?', agent);
      if (mine?.kind === 'plan') { return { kind: 'plan', about: mine.about }; }
      if (mine?.checking) return { kind: 'checking', card: mine.card, try: mine.try };
      if (mine) { /* asking again is no sign of work */ const c = this.one('select * from cards where id=?', mine.card); return mine.kind === 'work' ? { kind: 'work', card: c.id, try: mine.try, from: c.resume } : { kind: 'review', card: c.id, try: mine.try, sha: c.sha }; }
      // three jobs in a row without any result: this chat asks, but does not work
      if (a.lost >= CFG.maxLost) { this.run('update agents set lost=0, idle=0, parked=1 where id=?', agent); this.ev(now, 'chat.no_work', null, agent); return { kind: 'park' }; }
      if (this.flag('paused')) return idle('paused');
      if (a.role === 'planner') { const p = this.planWork(); if (p && !this.wontPlan(p, agent)) { this.run("insert into jobs(card,agent,kind,try,last,since,about) values('PLAN',?,'plan',0,?,?,?)", agent, now, now, p); this.run('update agents set idle=0 where id=?', agent); this.ev(now, 'plan.started', null, agent); return { kind: 'plan', about: p }; } }
      const on = this.online(now), here = this.here(now), broken = this.flag('broken');
      for (const c of this.all("select * from cards where state='review' and click=0 and id not in (select card from jobs) order by ord")) if (this.mayReview(c, a)) { this.deal(c, agent, 'review', c.try, now); return { kind: 'review', card: c.id, try: c.try, sha: c.sha }; }
      if (a.role === 'planner') return this.nothingLeft() ? this.home(agent) : idle('reviews or plans');
      if (!broken && this.backlog(on)) return idle('reviews');
      const done = this.doneSet(); const reserved: any[] = []; const locks = this.all('select * from locks'); // read once per question
      for (const c of this.all("select * from cards where state='ready' and held=0 order by ord")) {
        if (c.own) { if (!this.free(c, locks)) { if (c.waiting_since !== null && now - c.waiting_since >= CFG.patience) reserved.push(c); } continue; }
        if (broken && !c.repair) continue; // while main is broken only its repair is worked on
        if (!this.depsDone(c, done)) continue;
        const patient = c.waiting_since !== null && now - c.waiting_since > CFG.patience; const mark = () => { if (c.waiting_since === null) this.run('update cards set waiting_since=? where id=?', now, c.id); };
        if (!this.free(c, locks)) { mark(); if (patient) reserved.push(c); continue; }
        if (reserved.some((k) => this.wants(c, k))) { mark(); continue; }
        if (this.refusedWork(c.id, agent) || !this.guard(c, agent, here)) { // not for this chat; keep its place only if somebody else here can take it
          mark(); if (patient && on.some((o) => o.id !== agent && !this.refusedWork(c.id, o.id) && this.guard(c, o.id, here))) reserved.push(c); continue;
        }
        const t = c.try + 1; this.run("update cards set state='working', try=?, sha=null, approver=null, waiting_since=null, back_why=null where id=?", t, c.id);
        this.lock(c); this.run('insert or ignore into touched(card,agent) values(?,?)', c.id, agent); this.deal(c, agent, 'work', t, now);
        return { kind: 'work', card: c.id, try: t, from: c.resume };
      }
      return this.nothingLeft() ? this.home(agent) : idle('files or other cards');
    })();
  }
  /** Everything is finished, main is fine, nothing is planned, nothing waits for the owner's yes, and no goal has anything left for later. While the owner tries a prototype the chats wait, so that they are still there for the next stage. */
  /** The owner still has something to try: until then nothing is finished, because the answer may be a repair. */
  trying: () => boolean = () => false;
  private nothingLeft(): boolean { return !this.trying() && !this.flag('broken') && !this.one("select 1 x from cards where state not in ('done','replaced')") && !this.one('select 1 x from proposal') && !this.one("select 1 x from wishes where state='open'") && !this.one('select 1 x from later'); }
  private home(agent: string): Job { this.run('update agents set idle=0, parked=1 where id=?', agent); return { kind: 'done' }; }
  private deal(c: any, agent: string, kind: string, t: number, now: number) { this.run('update agents set idle=0 where id=?', agent); this.run('insert into jobs(card,agent,kind,try,last,since) values(?,?,?,?,?,?)', c.id, agent, kind, t, now, now); this.run('insert into dealt(card,try,agent,kind) values(?,?,?,?)', c.id, t, agent, kind); this.ev(now, `${kind}.started`, c.id, agent); }

  /** A changed file, a command, or a running check. */
  sign(agent: string, card: string, t: number, now: number, age = 0): Res { return this.tx(now, () => { /* the last sign of work only ever moves forward, whatever the clock or the helper of another PC says */ const r = this.run('update jobs set last=max(last,?) where card=? and agent=? and try=?', now - age, card, agent, t); if (r.changes !== 1) return { ok: false, code: 'NOT_YOURS' }; this.run('update agents set seen=max(seen,?) where id=?', now - age, agent); return { ok: true }; }); }

  /** Jobs without a sign of work for too long. The coordinator first saves the files, then calls reclaim. savedSha is null if nothing was changed, and 'UNKNOWN' if the PC of the chat is away, so that nobody can look. */
  overdue(now: number): any[] { return this.tx(now, () => this.all('select * from jobs where checking=0 and last<?', now - CFG.quiet)); }
  reclaim(card: string, agent: string, t: number, saved: string | null, now: number): Res {
    return this.tx(now, () => { const unknown = saved === 'UNKNOWN', savedSha = unknown ? null : saved;
      const j = this.one('select * from jobs where card=? and agent=? and try=? and checking=0 and last<?', card, agent, t, now - CFG.quiet); if (!j) return { ok: false, code: 'CAME_BACK' };
      if (!saved) this.run('update agents set lost=lost+1 where id=?', agent); else if (!unknown) this.busy(agent);
      if (j.kind !== 'work') { this.run('delete from jobs where card=?', card); this.ev(now, `${j.kind}.quiet`, card, agent); return { ok: true }; }
      if (savedSha) this.run('insert into saved(card,try,agent,sha,why) values(?,?,?,?,?)', card, t, agent, savedSha, 'quiet'); else if (!unknown) this.forget(card, agent); this.tell(agent, `late:${card}:${t}`);
      this.back(card, 'quiet', savedSha, false, now); return { ok: true };
    });
  }
  /** The other PC is back and sends what lay in a card folder whose try has ended meanwhile. The work is kept, and the next chat goes on from it if nobody has started the card again. sha is null if nothing was changed there. */
  saveLate(agent: string, card: string, t: number, sha: string | null, now: number): Res { return this.tx(now, () => { const c = this.one('select * from cards where id=?', card); if (!c || this.one("select 1 x from jobs where card=? and agent=? and try=? and kind='work'", card, agent, t)) return { ok: false, code: 'NOT_OPEN' }; if (!sha) { this.forget(card, agent); return { ok: true, note: 'nothing' }; } if (!this.one('select 1 x from saved where sha=? union select 1 from tries where sha=?', sha, sha)) this.run('insert into saved(card,try,agent,sha,why) values(?,?,?,?,?)', card, t, agent, sha, 'other PC'); this.run('insert or ignore into touched(card,agent) values(?,?)', card, agent); this.run("update cards set resume=? where id=? and state='ready' and held=0 and try=?", sha, card, t); this.ev(now, 'work.saved_late', card, agent); return { ok: true }; }); }
  /** This chat had the card but changed nothing on it, so it may review it. */
  private forget(card: string, agent: string) { /* a mark that came with saved work stays */ if (!this.one('select 1 x from tries where card=? and agent=?', card, agent) && !this.one('select 1 x from saved where card=? and agent=?', card, agent)) this.run('delete from touched where card=? and agent=? and kept=0', card, agent); }
  private busy(agent: string) { this.run('update agents set lost=0 where id=?', agent); }
  private back(card: string, why: string, sha: string | null, fail: boolean, now: number) {
    const c = this.one('select * from cards where id=?', card); const fails = c.fails + (fail ? 1 : 0); const state = fails >= CFG.maxFails ? 'stopped' : 'ready';
    this.run('update cards set state=?, fails=?, approver=null, resume=coalesce(?,resume), sha=null, back_why=?, waiting_since=null, click=0 where id=?', state, fails, sha, why, card);
    this.run('delete from jobs where card=?', card); this.unlock(card); this.ev(now, `back.${why}`, card, null);
  }
  private stop(card: string, why: string, now: number) { this.run("update cards set state='stopped', back_why=? where id=?", why, card); this.ev(now, `stopped.${why}`, card, null); }

  /** The chat asked to hand in; the coordinator now runs the card's check. Its own time limit ends it, so silence does not count. */
  startCheck(agent: string, card: string, t: number, now: number, sha = '', untouched = false): Res { return this.tx(now, () => { this.run('update agents set seen=?, idle=0 where id=?', now, agent); return this.begin(agent, card, t, now, sha, untouched); }); }
  /** untouched: none of the card's files, `rely on` included, changed on main since the chat started. */
  private begin(agent: string, card: string, t: number, now: number, sha: string, untouched: boolean): Res {
    const j = this.one("select * from jobs where card=? and agent=? and try=? and kind='work'", card, agent, t);
    if (j) { if (j.checking && j.sha === sha) return { ok: false, code: 'CHECKING' }; this.run('update jobs set checking=1, sha=?, last=? where card=?', sha, now, card); return j.checking ? { ok: true, note: 'replaced' } : { ok: true }; }
    // Late: the card went back only because the chat was silent, and nothing has happened to it since. Then the chat gets card and locks back.
    const c = this.one('select * from cards where id=?', card), last = this.one("select * from dealt where card=? and kind='work' order by n desc limit 1", card);
    if (c && c.state === 'ready' && !c.held && c.try === t && c.back_why === 'quiet' && last?.agent === agent && last.try === t && untouched && this.depsDone(c, this.doneSet()) && !this.one('select 1 x from jobs where agent=?', agent) && this.free(c) && (!this.flag('broken') || c.repair)) {
      this.lock(c); this.run('insert or ignore into touched(card,agent) values(?,?)', card, agent); this.run("update cards set state='working', back_why=null, waiting_since=null where id=?", card); this.run("insert into jobs(card,agent,kind,try,last,since,checking,sha) values(?,?,'work',?,?,?,1,?)", card, agent, t, now, now, sha); this.untell(agent, `late:${card}:${t}`); this.ev(now, 'work.late_ok', card, agent); return { ok: true, note: 'late' };
    }
    return this.tooLate(card, t, agent, sha);
  }
  /** The check of a handed-in commit passed: hand it in for the chat, and tell it with its next command. Only the commit that the job waits for counts. A replaced or stopped check changes nothing. */
  checkPassed(agent: string, card: string, t: number, sha: string, now: number): Res {
    return this.tx(now, () => { const j = this.one("select * from jobs where card=? and agent=? and try=? and kind='work'", card, agent, t); if (!j?.checking || j.sha !== sha) return { ok: false, code: 'OLD' }; const x = this.receive(agent, card, t, sha, now); this.tell(agent, `in:${card}:${t}`); return x; });
  }
  /** A failed check goes back to the same chat. The fifth in one try ends the try as a failed round. */
  checkFailed(agent: string, card: string, t: number, sha: string, now: number): Res {
    return this.tx(now, () => {
      const j = this.one("select * from jobs where card=? and agent=? and try=? and kind='work'", card, agent, t); if (!j?.checking || j.sha !== sha) return { ok: false, code: 'OLD' };
      this.run('insert into saved(card,try,agent,sha,why) values(?,?,?,?,?)', card, t, agent, sha, 'check failed');
      if (j.bad + 1 >= CFG.maxBad) { this.back(card, 'checks failed', sha, true, now); this.tell(agent, `over:${card}:${t}`); return { ok: false, code: 'TRY_OVER' }; }
      this.run('update jobs set checking=0, bad=bad+1, last=? where card=?', now, card); this.tell(agent, `failed:${card}:${t}`); return { ok: true };
    });
  }
  /** The hand-in changes the package list. Nothing runs before the owner has clicked. The chat is free meanwhile: the card waits, not the chat. */
  needsClick(agent: string, card: string, t: number, sha: string, now: number): Res {
    return this.tx(now, () => { const j = this.one("select * from jobs where card=? and agent=? and try=? and kind='work'", card, agent, t); if (!j?.checking || j.sha !== sha) return { ok: false, code: 'OLD' }; const x = this.receive(agent, card, t, sha, now); this.run('update cards set click=1 where id=?', card); this.tell(agent, `click:${card}:${t}`); return x; });
  }
  /** What became of it: the owner said yes and the check passed or failed, or the owner sent it back. */
  clicked(card: string, end: 'passed' | 'failed' | 'refused', now: number): Res {
    return this.tx(now, () => { const c = this.one('select * from cards where id=? and click=1', card); if (!c || c.state !== 'review') return { ok: false, code: 'NOT_OPEN' }; if (end === 'passed') this.run('update cards set click=0 where id=?', card); else this.back(card, end === 'failed' ? 'checks failed' : 'owner said no', c.sha, true, now); return { ok: true }; });
  }
  /** After a restart no check is running any more. */
  restarted(now: number) { this.tx(now, () => { for (const j of this.all('select * from jobs where checking=1')) this.tell(j.agent, `again:${j.card}:${j.try}`); this.run('update jobs set checking=0, last=? where checking=1', now); }); }

  /** Refused, but kept. The chat did work on this card, so it can never review it. */
  private tooLate(card: string, t: number, agent: string, sha: string): Res {
    this.untell(agent, `late:${card}:${t}`); // it hears that now, as the answer to its command
    if (this.one('select 1 x from cards where id=?', card)) { if (!this.one('select 1 x from saved where sha=?', sha)) this.run('insert into saved(card,try,agent,sha,why) values(?,?,?,?,?)', card, t, agent, sha, 'too late'); this.run('insert or ignore into touched(card,agent) values(?,?)', card, agent); this.run("delete from jobs where card=? and agent=? and kind='review'", card, agent); if (sha) this.run("update cards set resume=? where id=? and state='ready' and try=?", sha, card, t); }
    return { ok: false, code: 'STALE' };
  }
  /** For tests: submit and a check that passes at once. */
  handIn(agent: string, card: string, t: number, sha: string, untouched: boolean, now: number): Res {
    return this.tx(now, () => { this.run('update agents set seen=? where id=?', now, agent); if (this.one('select 1 x from tries where card=? and try=? and sha=? and agent=?', card, t, sha, agent)) return { ok: true, note: 'repeat' }; const b = this.begin(agent, card, t, now, sha, untouched); return b.ok || b.code === 'CHECKING' ? this.receive(agent, card, t, sha, now) : b; });
  }
  private receive(agent: string, card: string, t: number, sha: string, now: number): Res {
    if (this.one('select 1 x from tries where card=? and try=? and sha=? and agent=?', card, t, sha, agent)) return { ok: true, note: 'repeat' };
    if (!this.one("select 1 x from jobs where card=? and agent=? and try=? and kind='work'", card, agent, t)) return this.tooLate(card, t, agent, sha);
    this.busy(agent); this.run('insert into tries values(?,?,?,?)', card, t, agent, sha); this.run("update cards set state='review', sha=?, back_why=null, waiting_since=null where id=?", sha, card); this.run('delete from jobs where card=?', card); this.ev(now, 'work.in', card, agent); return { ok: true };
  }
  judge(agent: string, card: string, t: number, sha: string, approve: boolean, now: number): Res {
    return this.tx(now, () => {
      this.run('update agents set seen=? where id=?', now, agent);
      const c = this.one('select * from cards where id=?', card); const j = this.one("select * from jobs where card=? and agent=? and try=? and kind='review'", card, agent, t);
      const owner = agent === 'OWNER';
      const last = this.one("select * from dealt where card=? and kind='review' order by n desc limit 1", card);
      if (!j && approve && c?.approver === agent && c.try === t && ['merging', 'done'].includes(c.state)) return { ok: true, note: 'repeat' };
      const late = !j && !owner && c?.try === t && last?.agent === agent && last.try === t && !this.one('select 1 x from jobs where card=? or agent=?', card, agent) && this.mayReview(c, this.one('select * from agents where id=?', agent));
      if (!c || c.click || c.state !== 'review' || c.sha !== sha || c.try !== t || (!j && !late && !owner)) return { ok: false, code: 'STALE' };
      this.run('delete from jobs where card=?', card); if (!owner) this.busy(agent);
      if (!approve) { this.back(card, 'changes', c.sha, true, now); return { ok: true }; }
      this.run("update cards set state='merging', approver=? where id=?", agent, card); this.run("insert into line(card,try,sha,state) values(?,?,?,'waiting')", card, t, sha); this.ev(now, 'review.approved', card, agent); return { ok: true };
    });
  }
  /** One more single file. Yes at once, or no. */
  need(agent: string, card: string, t: number, file: string, now: number): Res {
    return this.tx(now, () => {
      const j = this.one("select * from jobs where card=? and agent=? and try=? and kind='work'", card, agent, t); if (!j) return { ok: false, code: 'STALE' };
      const c = this.one('select * from cards where id=?', card); const w: string[] = JSON.parse(c.writes); const f = fold(file); if (f === '') return { ok: false, code: 'NOT_A_FILE' };
      if (w.some((p) => f === fold(p) || f.startsWith(fold(p) + '/'))) return { ok: true, note: 'already yours' };
      if (c.extra >= CFG.maxExtra) return { ok: false, code: 'TOO_MANY' };
      if (this.all('select path from locks where card<>?', card).some((o) => clash(o.path, f))) return { ok: false, code: 'BUSY' };
      const done = this.doneSet(); if (this.all("select * from cards where state='ready' and held=0 and waiting_since is not null and waiting_since<?", now - CFG.patience).some((k) => this.depsDone(k, done) && [...JSON.parse(k.writes), ...JSON.parse(k.relies)].some((p: string) => clash(p, f)))) return { ok: false, code: 'BUSY' };
      const plan = this.one('select body b from proposal'); if (plan && (JSON.parse(plan.b) as Change).cards.some((n) => [...n.writes, ...(n.relies ?? [])].some((p) => clash(p, f)))) return { ok: false, code: 'BUSY' }; // the owner is reading a plan that counts on this file
      this.run('update jobs set last=? where card=?', now, card); this.run('update cards set writes=?, relies=?, extra=extra+1 where id=?', JSON.stringify([...w, file]), JSON.stringify((JSON.parse(c.relies) as string[]).filter((p) => fold(p) !== f)), card);
      this.run("delete from locks where card=? and kind='steady' and path=?", card, f); this.run('insert or ignore into locks values(?,?,?)', card, 'write', f); this.ev(now, 'work.widened', card, agent); return { ok: true };
    });
  }
  /** toPlanner: a needed file was refused. savedSha: the chat's files, or null if it changed nothing. */
  giveBack(agent: string, card: string, t: number, toPlanner: boolean, savedSha: string | null, now: number): Res {
    return this.tx(now, () => {
      const j = this.one('select * from jobs where card=? and agent=? and try=?', card, agent, t); if (!j) return { ok: false, code: 'STALE' };
      if (j.kind === 'plan') { this.run('insert or ignore into declined values(?,?,?,?)', `PLAN:${j.about}`, agent, 'plan', 0); this.run("delete from jobs where card='PLAN'"); this.busy(agent); this.ev(now, 'plan.given_back', null, agent); return { ok: true }; }
      this.run('insert or ignore into declined values(?,?,?,?)', card, agent, j.kind, t);
      if (j.kind === 'review') { this.run('delete from jobs where card=?', card); this.ev(now, 'review.given_back', card, agent); return { ok: true }; }
      if (savedSha) this.run('insert into saved(card,try,agent,sha,why) values(?,?,?,?,?)', card, t, agent, savedSha, 'given back'); else this.forget(card, agent); this.busy(agent);
      this.back(card, 'given back', savedSha, false, now);
      if (toPlanner || this.one("select count(distinct agent) n from declined where card=? and kind='work'", card).n >= 2) this.stop(card, 'given back', now);
      return { ok: true };
    });
  }
  /** The owner frees a card. Not once the merge line has started testing it. */
  takeBack(card: string, savedSha: string | null, now: number): Res {
    return this.tx(now, () => {
      const c = this.one('select * from cards where id=?', card); if (!c || !['working', 'review', 'merging'].includes(c.state)) return { ok: false, code: 'NOT_OPEN' };
      if (c.own) { if (!this.run("delete from line where card=? and state='waiting'", card).changes) return { ok: false, code: 'LANDING' }; this.drop(card, now); return { ok: true }; }
      if (c.state === 'merging') { if (this.run("delete from line where card=? and state='waiting'", card).changes === 0) return { ok: false, code: 'LANDING' }; }
      const j = this.one("select * from jobs where card=? and kind='work'", card), keep = savedSha ?? (j?.checking ? j.sha : null); if (j && keep) this.run('insert into saved(card,try,agent,sha,why) values(?,?,?,?,?)', card, j.try, j.agent, keep, 'taken back'); if (j) this.tell(j.agent, `late:${card}:${j.try}`);
      this.back(card, 'owner', keep ?? c.sha, false, now); return { ok: true };
    });
  }
  /** Why a plan cannot be taken. It may add cards, take over or drop cards that nobody has started, and let such cards wait for new ones. */
  private planProblems(p: Change, fault = this.fault()): string[] {
    const cards = new Map(this.all('select * from cards').map((c) => [c.id as string, c])); const out: string[] = []; const ids = new Set<string>();
    if (!p.cards.length && !p.drop.length) out.push('There are no cards.');
    for (const n of p.cards) { if (cards.has(n.id) || ids.has(n.id)) out.push(`${n.id}: this number is taken. Use a new one.`); ids.add(n.id); }
    for (const id of this.held(p)) {
      const c = cards.get(id);
      if (!c || c.own) out.push(`${id}: this card does not exist.`);
      else if (['working', 'review', 'merging'].includes(c.state)) out.push(`${id}: a chat is working on it. Leave it as it is.`);
      else if (c.state === 'done') out.push(`${id}: it is finished. Leave it as it is.`);
      else if (c.state === 'replaced') out.push(`${id}: it was already replaced.`);
    }
    for (const id of p.drop) if (p.cards.some((n) => n.replaces === id)) out.push(`${id}: a card cannot be dropped and taken over.`);
    const wait = this.waits(p);
    for (const [id, d] of wait) for (const x of d) if (!wait.has(x) || cards.get(x)?.own) out.push(`${id}: it waits for ${x}, which does not exist.`);
    // While main is broken only repairs are worked on, so a repair that waited for ordinary work would wait forever.
    const fixes = (n: NewCard) => !!n.repair || !!(n.replaces && cards.get(n.replaces)?.repair);
    if (fault && fault === this.fault()) {
      const ok = new Set([...[...cards.values()].filter((c) => c.repair || c.state === 'done').map((c) => c.id as string), ...p.cards.filter(fixes).map((n) => n.id)]);
      for (const n of p.cards) if (fixes(n)) for (const d of wait.get(n.id) ?? []) if (!ok.has(d)) out.push(`${n.id}: it repairs the project, so it cannot wait for ${d}.`);
    }
    const seen = new Map<string, number>();
    const walk = (id: string): boolean => { if (seen.get(id) === 2) return false; if (seen.get(id) === 1) return true; seen.set(id, 1); for (const d of wait.get(id) ?? []) if (walk(d)) return true; seen.set(id, 2); return false; };
    for (const id of wait.keys()) if (walk(id)) { out.push('Cards would wait for each other in a circle.'); break; }
    return out;
  }
  /** Old cards that this plan touches. They are held until the owner answers. */
  private held(p: Change): Set<string> { return new Set([...p.cards.map((n) => n.replaces).filter((x): x is string => !!x), ...p.drop, ...p.more.map((m) => m.id)]); }
  /** Who waits for whom once this plan is in force. A replaced card stands for the cards that took over from it, a dropped one for nobody. */
  private waits(p: Change): Map<string, string[]> {
    const cards = new Map(this.all('select * from cards').map((c) => [c.id as string, c])); const gone = new Set([...p.cards.map((n) => n.replaces).filter(Boolean), ...p.drop]);
    const follow = (id: string, depth = 0): string[] => {
      if (depth > 50) return [id]; if (gone.has(id)) return p.cards.filter((n) => n.replaces === id).map((n) => n.id);
      const c = cards.get(id); return c?.state === 'replaced' && c.replaced_by ? (JSON.parse(c.replaced_by) as string[]).flatMap((x) => follow(x, depth + 1)) : [id];
    };
    const list = (ids: string[]) => [...new Set(ids.flatMap((d) => follow(d)))]; const m = new Map<string, string[]>();
    for (const c of cards.values()) if (c.state !== 'replaced' && !gone.has(c.id)) m.set(c.id, list([...JSON.parse(c.deps), ...(p.more.find((x) => x.id === c.id)?.deps ?? [])]));
    for (const n of p.cards) m.set(n.id, list(n.deps ?? [])); return m;
  }
  /** The planner sends a plan. more: old cards that shall also wait for new ones, such as the finish card of their feature. drop: cards nobody needs any more. */
  propose(cards: NewCard[], now: number, about = '', more: { id: string; deps: string[] }[] = [], drop: string[] = [], by = '', later: string[] | null = null): { ok: boolean; problems: string[] } {
    return this.tx(now, () => {
      const has = this.one("select agent from jobs where card='PLAN'"); if (by && has && has.agent !== by) return { ok: false, problems: ['Another planner has this job now.'] };
      if (this.one('select 1 x from proposal')) return { ok: false, problems: ['The owner is still reading the last plan.'] };
      const p: Change = { cards, more, drop, later }; const bad = this.planProblems(p); if (bad.length) return { ok: false, problems: bad };
      this.run('insert into proposal values(1,?,?,?)', JSON.stringify(p), about, this.fault()); if (has) this.busy(has.agent); this.run("delete from jobs where card='PLAN'");
      for (const id of this.held(p)) this.run('update cards set held=1, waiting_since=null where id=?', id); this.ev(now, 'plan.sent', null, null); return { ok: true, problems: [] };
    });
  }
  /** main is broken, but the cause lies outside the project, such as a program that blocks a port. The planner writes only a note. Until the owner has answered it, nobody is asked to plan a repair. */
  note(now: number, by = ''): Res { return this.tx(now, () => { const has = this.one("select agent, about from jobs where card='PLAN'"); if (!has || has.about !== 'repair' || (by && has.agent !== by)) return { ok: false, code: 'STALE' }; this.busy(has.agent); this.run("delete from jobs where card='PLAN'"); this.setFlag('note', 1); return { ok: true }; }); }
  /** The owner has done what the note asks for. main is tested again right after. */
  noteDone(now: number) { this.tx(now, () => this.setFlag('note', 0)); }
  /** The owner says yes. Everything is looked at once more, then changed in one step. */
  approve(now: number): { ok: boolean; problems: string[] } {
    return this.tx(now, () => {
      const row = this.one('select body, about, fault from proposal'); if (!row) return { ok: false, problems: ['There is no plan.'] };
      const p: Change = JSON.parse(row.body); this.run('delete from proposal'); this.run('update cards set held=0 where held=1'); const bad = this.planProblems(p, row.fault); if (bad.length) return { ok: false, problems: bad };
      this.apply(p, now, row.fault, this.goalOf(String(row.about))); this.setLater(String(row.about), p.later); if (String(row.about).startsWith('wish:')) this.run("update wishes set state='planned' where id=?", Number(String(row.about).slice(5))); this.ev(now, 'plan.approved', null, null); return { ok: true, problems: [] };
    });
  }
  /** The owner drops a card that nobody works on. Nobody waits for it any more. */
  dropCard(card: string, now: number): Res { return this.tx(now, () => { const c = this.one('select * from cards where id=?', card); if (!c || c.own || c.held || !['ready', 'stopped'].includes(c.state)) return { ok: false, code: 'NOT_OPEN' }; const p: Change = { cards: [], more: [], drop: [card], later: null }; if (this.planProblems(p).length) return { ok: false, code: 'NEEDED' }; this.apply(p, now); return { ok: true }; }); }
  private apply(p: Change, now: number, fault = 0, goal: number | null = null) {
    const wait = this.waits(p); const old = new Map(this.all('select * from cards').map((c) => [c.id as string, c]));
    for (const n of p.cards) {
      this.addCard(n.id, n.writes, wait.get(n.id)!, n.relies ?? [], n.ord); const o = n.replaces ? old.get(n.replaces) : null; this.run('update cards set goal=? where id=?', o?.goal ?? goal, n.id);
      if (fault && fault === this.fault() && (n.repair || o?.repair)) this.run('update cards set repair=1 where id=?', n.id);
      // Saved work moves on to the new card, and with it the knowledge of who wrote it. Such a mark is never taken away again.
      if (o?.resume) { this.run('update cards set resume=? where id=?', o.resume, n.id); this.run('insert or ignore into touched(card,agent,kept) select ?, agent, 1 from touched where card=?', n.id, o.id); }
    }
    for (const [id, d] of wait) if (old.has(id)) this.run('update cards set deps=? where id=?', JSON.stringify(d), id);
    for (const g of new Set([...p.cards.map((n) => n.replaces).filter(Boolean), ...p.drop])) { this.run("update cards set state='replaced', replaced_by=? where id=?", JSON.stringify(p.cards.filter((n) => n.replaces === g).map((n) => n.id)), g); this.ev(now, p.drop.includes(g!) ? 'dropped' : 'replaced', g as string, null); }
  }
  /** The owner wants something else. The held cards are free again. */
  decline(now: number): Res { return this.tx(now, () => { if (!this.run('delete from proposal').changes) return { ok: false, code: 'NO_PLAN' }; this.run('update cards set held=0 where held=1'); this.ev(now, 'plan.sent_back', null, null); return { ok: true }; }); }
  /** What the board must ask the owner for. Also stops cards that everybody here has given back.
   *  plan: answer it. wake: these chats have something to do but were told to stop, or fell silent. planner: paste the planner line into a chat.
   *  reviewer: no chat may review these cards; add one, or review them yourself. chats: there is work that none of the known chats may take. */
  asks(now: number): { plan: boolean; planJob: string | null; wake: string[]; planner: boolean; reviewer: string[]; chats: boolean; slow: string[]; clicks: string[]; note: boolean; stages: number[]; tryIt: number[] } {
    return this.tx(now, () => {
      const on = this.online(now), here = this.here(now), done = this.doneSet(), broken = this.flag('broken');
      const hands = here.filter((o) => o.role === 'crew'); for (const c of this.all("select * from cards where state='ready' and held=0")) if (!c.own && this.depsDone(c, done) && hands.length && hands.every((o) => this.refusedWork(c.id, o.id))) this.stop(c.id, 'given back', now);
      const known = this.all(`select * from agents where gone=0 and (${this.near} or id in (select agent from jobs)) order by seen desc`, now - CFG.pcAway); const wake = new Set<string>(); const out = { plan: !!this.one('select 1 x from proposal'), planJob: this.planWork(), wake: [] as string[], planner: false, reviewer: [] as string[], chats: false, slow: this.all('select card from jobs where checking=0 and since<?', now - CFG.slow).map((j) => j.card as string), clicks: this.all('select id from cards where click=1').map((c) => c.id as string), note: this.flag('note'), stages: [] as number[], tryIt: [] as number[] }; if (this.flag('paused')) return out;
      // The first stage of a goal is a prototype: its own cards have to be done, and the owner has to have tried it, before the next one is offered. If the owner wanted no prototype, the goal counts as tried from the start. What else is going on in the project plays no role. Later stages are offered as soon as no more cards are left than there are chats. While main is broken nothing is offered.
      const left = this.one("select count(*) n from cards where state not in ('done','replaced')").n, chats = known.filter((o) => o.role === 'crew').length;
      if (!broken) for (const { g } of this.all("select distinct goal g from later where goal not in (select goal from wishes where kind='stage' and state='open')")) { if (this.one("select 1 x from wishes where kind='stage' and goal=? union select 1 from tried where goal=?", g, g)) { if (left <= chats) out.stages.push(g); continue; } const busy_ = this.one("select 1 x from cards where goal=? and state not in ('done','replaced')", g) || this.one("select 1 x from wishes where state='open' and (goal=? or id=?)", g, g); if (!busy_) out.tryIt.push(g); }
      /** One of these may do it. Best is a chat without a job that is asking right now. Otherwise one that was told to stop or fell silent is woken, one for each job, so that the whole crew comes back and not just one chat. If all of them are busy, one of them will get to it. */
      const busy = new Set(this.all('select agent from jobs').map((j) => j.agent as string)), used = new Set<string>();
      const need = (who: any[]): boolean => { if (!who.length) return false; const idle = who.filter((o) => !busy.has(o.id) && !used.has(o.id)); const c = idle.find((o) => this.listening(o, now)) ?? idle[0]; if (c) { used.add(c.id); if (!this.listening(c, now)) wake.add(c.id); } return true; };
      if (out.planJob && !need(known.filter((o) => o.role === 'planner' && !this.wontPlan(out.planJob!, o.id)))) out.planner = true;
      for (const c of this.all("select * from cards where state='review' and click=0 and id not in (select card from jobs)")) if (!need(known.filter((o) => this.mayReview(c, o)))) out.reviewer.push(c.id);
      if (broken || !this.backlog(on)) { const locks = this.all('select * from locks'); const crew = known.filter((o) => o.role === 'crew'); const soon: any[] = []; for (const c of this.all("select * from cards where state='ready' and held=0 and own=0 order by ord")) { if ((broken && !c.repair) || !this.depsDone(c, done) || !this.free(c, locks) || soon.some((k) => this.wants(c, k))) continue; /* only cards that could be open together */ soon.push(c); if (!need(crew.filter((o) => !this.refusedWork(c.id, o.id) && this.guard(c, o.id, here)))) out.chats = true; } }
      out.wake = [...wake]; return out;
    });
  }

  // ---- merge line: three separate steps, so that a crash can fall between any two ----
  lineBuild(repo: Repo, batch: number, now: number): number[] {
    if (this.one("select 1 x from line where state in ('built','green')")) return [];
    const broken = this.flag('broken'); const rows = this.all(`select * from line where state='waiting' ${broken ? 'and card in (select id from cards where repair=1)' : ''} order by id limit ?`, batch); if (!rows.length) return [];
    const base = repo.main; let tip = base; const built: [number, string][] = [];
    for (const r of rows) { const m = repo.merge(tip, r.sha); if (m === null) { this.tx(now, () => { if (!this.run("update line set state='conflict' where id=? and state='waiting'", r.id).changes) return; /* taken back meanwhile */ if (this.one('select own o from cards where id=?', r.card).o) this.drop(r.card, now); else this.back(r.card, 'text conflict', r.sha, false, now); }); continue; } tip = m; built.push([r.id, tip]); }
    if (!built.length) return [];
    return this.tx(now, () => { const ok: number[] = []; for (const [id, cand] of built) if (this.run("update line set state='built', candidate=?, base=? where id=? and state='waiting'", cand, base, id).changes) ok.push(id); if (ok.length !== built.length) { for (const id of ok) this.run("update line set state='waiting', candidate=null, base=null where id=?", id); return []; } return ok; });
  }
  lineResult(ids: number[], green: boolean, now: number) {
    this.tx(now, () => { for (const id of ids) { const r = this.one("select * from line where id=? and state='built'", id); if (!r) continue; if (green) this.run("update line set state='green' where id=?", id); else if (ids.length > 1) this.run("update line set state='waiting', candidate=null, base=null where id=?", id); else { this.run("update line set state='failed' where id=?", id); const c = this.one('select merge_fails m from cards where id=?', r.card); this.run('update cards set merge_fails=merge_fails+1 where id=?', r.card); if (this.one('select own o from cards where id=?', r.card).o) this.drop(r.card, now); else this.back(r.card, 'merge failed', r.sha, c.m > 0, now); } } }); // the first time is nobody's fault
  }
  /** The check failed twice in a row on main itself. Nobody is blamed, and only a repair may land. */
  mainBroken(now: number) { this.tx(now, () => { if (!this.flag('broken')) this.setFlag('faults', this.count('faults') + 1); this.setFlag('broken', 1); this.run("update cards set repair=1 where own=1 and state in ('ready','merging')"); this.run("update line set state='waiting', candidate=null, base=null where state='built'"); this.ev(now, 'main.broken', null, null); }); }
  /** Every 10 minutes while main is broken, and when the owner presses the button, main is tested again. It may have been a port, the network or the date. A pass ends the mode. */
  mainFine(now: number) { this.tx(now, () => { if (!this.flag('broken')) return; this.healed(); this.ev(now, 'main.fine', null, null); }); }
  /** The project is fine again, so repairs that are still open become ordinary cards. */
  private healed() { this.setFlag('broken', 0); this.setFlag('note', 0); this.run("update cards set repair=0 where state not in ('done','replaced')"); }
  /** A repair card. While main is broken, only repairs are dealt and landed. */
  repair(id: string, writes: string[], now: number) { this.tx(now, () => { this.addCard(id, writes, [], [], -1); this.run('update cards set repair=1 where id=?', id); }); }
  /** Every minute while main is broken: whoever holds a file that a repair waits for gives way, with the work saved. */
  clearWay(now: number, saveWork: (card: string) => string | null) {
    if (!this.flag('broken')) return; const fix = this.all("select * from cards where repair=1 and state='ready' and held=0"); if (!fix.length) return;
    const holders = this.all("select * from cards where repair=0 and state in ('working','review','merging')").filter((c) => fix.some((f) => this.wants(c, f))); // two cards that only read the same file do not disturb each other
    for (const h of holders) { const s = h.state === 'working' ? saveWork(h.id) : null; this.tx(now, () => { const c = this.one('select * from cards where id=?', h.id); if (c.state !== h.state || c.try !== h.try) return; const j = this.one("select * from jobs where card=? and kind='work'", c.id), keep = s ?? (j?.checking ? j.sha : null); if (c.state === 'merging' && !this.run("delete from line where card=? and state='waiting'", c.id).changes) return; if (j && keep) this.run('insert into saved(card,try,agent,sha,why) values(?,?,?,?,?)', c.id, j.try, j.agent, keep, 'gave way'); if (j) this.tell(j.agent, `late:${c.id}:${j.try}`); if (c.own) this.drop(c.id, now); else this.back(c.id, 'gave way', keep ?? c.sha, false, now); }); }
  }
  /** The owner's own change could not land: it leaves the line and the owner is told. */
  private drop(card: string, now: number) { this.run("update cards set state='replaced', back_why='own change did not land' where id=?", card); this.unlock(card); this.ev(now, 'own.dropped', card, null); }
  /** The owner's own commits go through the same line, as a card that is already approved. While main is broken they count as a repair. */
  land(id: string, writes: string[], sha: string, now: number, wait = false): Res {
    return this.tx(now, () => {
      const busy = this.all('select path p from locks').some((l) => writes.some((w) => clash(l.p, w))); if (busy && !wait) return { ok: false, code: 'BUSY' };
      this.addCard(id, writes, [], [], -2); this.run("update cards set approver='OWNER', try=1, own=1, repair=?, sha=?, waiting_since=? where id=?", this.flag('broken') ? 1 : 0, sha, now, id); if (!busy) this.ownGo(this.one('select * from cards where id=?', id)); return busy ? { ok: true, note: 'waits' } : { ok: true };
    });
  }
  private ownGo(c: any) { this.run("update cards set state='merging', waiting_since=null where id=?", c.id); this.lock(c); this.run("insert into line(card,try,sha,state) values(?,1,?,'waiting')", c.id, c.sha); }
  /** Every minute: own changes that were waiting for a file go as soon as it is free. */
  ownTurn(now: number) { this.tx(now, () => { for (const c of this.all("select * from cards where own=1 and state='ready' order by ord")) if (this.free(c)) this.ownGo(c); }); }
  lineFinish(repo: Repo, now: number, crashAfterMove = false): void {
    const rows = this.all("select * from line where state='green' order by id"); if (!rows.length) return; const last = rows[rows.length - 1];
    if (!repo.contains(repo.main, last.candidate) && !repo.move(last.base, last.candidate)) { this.tx(now, () => { for (const r of rows) this.run("update line set state='waiting', candidate=null, base=null where id=?", r.id); }); return; }
    if (crashAfterMove) throw new Error('CRASH');
    this.tx(now, () => { for (const r of rows) { this.run("update line set state='merged' where id=?", r.id); this.run("update cards set state='done' where id=?", r.card); this.unlock(r.card); this.ev(now, 'card.done', r.card, null); if (this.one('select repair r from cards where id=?', r.card).r) this.healed(); } });
  }
}

export interface NewCard { id: string; writes: string[]; relies?: string[]; deps?: string[]; ord: number; replaces?: string; repair?: boolean }
export interface Change { cards: NewCard[]; more: { id: string; deps: string[] }[]; drop: string[]; later?: string[] | null }
export interface Repo { main: string; merge(tip: string, sha: string): string | null; contains(tip: string, sha: string): boolean; move(expected: string, to: string): boolean }
export class FakeRepo implements Repo {
  parents = new Map<string, string[]>([['root', []]]); main = 'root'; n = 0; log: string[] = ['root'];
  commit(prefix: string): string { const s = `${prefix}${++this.n}`; this.parents.set(s, [this.main]); return s; }
  merge(tip: string, sha: string): string { const s = `m${++this.n}`; this.parents.set(s, [tip, sha]); return s; }
  contains(tip: string, sha: string): boolean { const seen = new Set<string>(); const st = [tip]; while (st.length) { const c = st.pop()!; if (c === sha) return true; if (seen.has(c)) continue; seen.add(c); st.push(...(this.parents.get(c) ?? [])); } return false; }
  move(expected: string, to: string): boolean { if (this.main !== expected) return false; this.main = to; this.log.push(to); return true; }
}
