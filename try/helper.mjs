// THROWAWAY SPIKE. Runs on the second PC. It keeps a copy of the project there, makes the card folders, looks for signs of work and carries files to the main PC. It decides nothing.
import http from 'node:http'; import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; import { Vault, git, inDir, settings } from './vault.mjs'; import { Place, local } from './place.mjs'; import { ask, slowKey } from './link.mjs';
const [address, code, root, state, portS] = process.argv.slice(2); const [host, port] = address.split(':'); const here = path.dirname(fileURLToPath(import.meta.url)); mkdirSync(state, { recursive: true }); settings(root); const cfg = path.join(state, 'link.json'); const say = (s) => console.log(new Date().toISOString().slice(11, 19), s);
if (!existsSync(cfg)) { // pairing: the code proves both sides to each other, and is used up afterwards
  let r; try { r = await ask({ host, port: Number(port), id: 'pair', key: slowKey(code) }, 'pair', { name: 'second PC' }); } catch (e) { say(`Could not pair: ${e.code ?? e.message}`); process.exit(1); } writeFileSync(cfg, JSON.stringify({ id: r.id, key: r.key })); say(`paired as ${r.id}`);
}
const me = JSON.parse(readFileSync(cfg, 'utf8')); const link = { host, port: Number(port), id: me.id, key: Buffer.from(me.key, 'base64') }; const vault = new Vault(path.join(state, 'copy.git'));
/** Gets a commit and everything it needs that is not here yet. */
const fetch_ = async (sha) => { if (vault.has(sha)) return; const have = [vault.main].filter(Boolean); vault.unpack(await ask(link, 'pack', { want: sha, have }, { bytes: true, wait: 600000 })); vault.keep('got', sha); };
let first; for (let told = false; !first; ) try { first = await ask(link, 'hello'); } catch (e) { if (!told) say(`The main PC cannot be reached (${e.code ?? e.message}). I keep trying.`); told = true; await new Promise((r) => setTimeout(r, Number(process.env.BEAT ?? 2000))); }
 await fetch_(first.main); vault.move('', first.main); if (!existsSync(path.join(root, '.git'))) { git('clone', '-q', vault.dir, root); inDir(root, 'remote', 'remove', 'origin'); }
const place = new Place(root, vault, path.join(state, 'jobs.json')); place.prepare(process.execPath, path.join(here, 'crew.mjs'), Number(portS));
let up = true, main = first.main, busy = false;
/** Every few seconds (once a minute in the product): report signs of work, and first of all hand over work that the main PC is waiting for. */
const beat = async () => { if (busy) return; busy = true; try {
  const r = await ask(link, 'beat', { ages: place.ages() }, { wait: 8000 }); for (const s of r.save) { const sha = place.saved(s.card, s.try); await ask(link, 'save', { ...s, sha, pack: sha ? vault.pack(sha, [place.start(s.card, s.try)]).toString('base64') : null }); say(`work on ${s.card}-${s.try}: ${sha ? 'sent' : 'nothing had changed'}`); }
  if (r.main !== main) { await fetch_(r.main); vault.move(main, r.main); main = r.main; place.update(main); } if (!up) say('The main PC is back.'); up = true;
} catch (e) { if (up) say(`The main PC cannot be reached (${e.code ?? e.message}). I keep trying.`); up = false; } finally { busy = false; } };
setInterval(beat, Number(process.env.BEAT ?? 2000)); await beat();
await local(http, Number(portS), place, async (cmd, name, args, signal) => {
  if (!up) { await beat(); if (!up) throw new Error('main PC away'); } // when the link is back, saved work goes first and commands after it
  if (args.taken?.ok && args.taken.sha) { const j = place.jobs.all[place.jobs.now[name]]; args.pack = args.taken.sha === j.start ? null : vault.pack(args.taken.sha, [j.start]).toString('base64'); }
  const r = await ask(link, 'cmd', { cmd, name, args }, { wait: 270000, signal }); if (r.open?.start) await fetch_(r.open.start); if (r.open?.sha) await fetch_(r.open.sha); if (r.open?.main) await fetch_(r.open.main); return r;
});
say(`ready. Chats on this PC work in ${root}`);
