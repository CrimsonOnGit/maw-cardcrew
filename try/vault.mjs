// THROWAWAY SPIKE. git work, used in the same way on both PCs: card folders, hand-in, and packs that carry commits from one PC to the other.
import { execFileSync } from 'node:child_process'; import { mkdirSync, rmSync, existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs'; import path from 'node:path';
const env = { ...process.env, GIT_AUTHOR_NAME: 'MAW Cardcrew', GIT_AUTHOR_EMAIL: 'crew@localhost', GIT_COMMITTER_NAME: 'MAW Cardcrew', GIT_COMMITTER_EMAIL: 'crew@localhost', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_GLOBAL: '/dev/null' }; let n = 0;
/** Card folders, check folders and hand-ins all use the line endings that the owner's project folder has on this PC. Otherwise every line would count as changed. */
export const settings = (root) => { const own = (k) => { try { return execFileSync('git', ['config', '--get', k], { cwd: existsSync(root) ? root : undefined, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim(); } catch { return ''; } }; const all = [['core.longpaths', 'true'], ['core.quotepath', 'false'], ['core.autocrlf', own('core.autocrlf') || 'false'], ...(own('core.eol') ? [['core.eol', own('core.eol')]] : [])]; env.GIT_CONFIG_COUNT = String(all.length); all.forEach(([k, v], i) => { env[`GIT_CONFIG_KEY_${i}`] = k; env[`GIT_CONFIG_VALUE_${i}`] = v; }); };
/** Only for the test: git fails once, or the program ends hard, while the change for a review is being read. */
const trap = (args) => { const f = process.env.TRAP; if (!f || !existsSync(f) || !args.includes('diff') || args.some((a) => ['--name-only', '--numstat', '--quiet'].includes(a))) return; const how = readFileSync(f, 'utf8'); rmSync(f); if (how === 'kill') process.kill(process.pid, 'SIGKILL'); throw new Error('fatal: made up for the test'); };
export const raw = (args, o = {}) => { trap(args); return execFileSync('git', args, { windowsHide: true, env: { ...env, ...(o.env ?? {}) }, cwd: o.cwd, input: o.input, encoding: o.bytes ? 'buffer' : 'utf8', stdio: [o.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], maxBuffer: 1 << 29 }); };
export const git = (...a) => raw(a).trim(); export const inDir = (cwd, ...a) => raw(a, { cwd }).trim(); const nul = (s) => s.split('\0').filter(Boolean);
export const inside = (list, f) => list.some((w) => { const a = w.replace(/^\.\//, '').replace(/\/$/, '').toLowerCase(), b = f.toLowerCase(); return a === '.' || a === '' || b === a || b.startsWith(a + '/'); });
export class Vault {
  constructor(dir) { this.dir = dir; if (!existsSync(dir)) git('init', '-q', '--bare', '-b', 'main', dir); }
  g(...a) { return git('--git-dir', this.dir, ...a); }
  get main() { try { return this.g('rev-parse', '--verify', '-q', 'refs/heads/main'); } catch { return ''; } }
  has(sha) { try { this.g('cat-file', '-e', `${sha}^{commit}`); return true; } catch { return false; } }
  contains(tip, sha) { try { this.g('merge-base', '--is-ancestor', sha, tip); return true; } catch { return false; } }
  merge(tip, sha, msg = 'Merge card') { try { const tree = this.g('-c', 'merge.renames=false', '-c', 'merge.directoryRenames=false', 'merge-tree', '--write-tree', tip, sha).split('\n')[0]; return this.g('commit-tree', tree, '-p', tip, '-p', sha, '-m', msg); } catch { return null; } }
  move(expected, to) { try { this.g('update-ref', 'refs/heads/main', to, ...(expected ? [expected] : [])); return true; } catch { return false; } }
  keep(name, sha) { this.g('update-ref', `refs/crew/${name}/${sha.slice(0, 12)}`, sha); }
  /** A card folder: one commit, no history, no remote. Made once; the mark is written last. */
  folder(dir, sha) {
    const mark = path.join(dir, '.git/crew-ready'); if (existsSync(mark) && readFileSync(mark, 'utf8') === sha) return 'left alone'; const ref = `refs/crew/start/${process.pid}-${++n}`; rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); mkdirSync(dir, { recursive: true }); this.g('update-ref', ref, sha);
    inDir(dir, 'init', '-q'); inDir(dir, 'fetch', '-q', '--depth', '1', '--no-tags', this.dir, ref); inDir(dir, 'checkout', '-q', '--detach', 'FETCH_HEAD'); rmSync(path.join(dir, '.git/FETCH_HEAD'), { force: true }); this.g('update-ref', '-d', ref); writeFileSync(mark, sha); return 'made';
  }
  /** Takes the files on the card and nothing else. when: the moment the card was dealt, so that the same files always give the same commit. */
  take(dir, start, base, allowed, message, when = '') {
    const idx = path.join(this.dir, `idx-${process.pid}-${++n}`), date = when ? { GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } : {}; const own = (...a) => raw(['--git-dir', this.dir, '--work-tree', dir, '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.bare=false', ...a], { env: { GIT_INDEX_FILE: idx, ...date } });
    try {
      own('read-tree', start); try { own('update-index', '-q', '--refresh'); } catch { /* something changed */ }
      const changed = [...new Set([...nul(own('diff-files', '--name-only', '-z')), ...nul(own('ls-files', '--others', '--exclude-standard', '-z'))])].filter((f) => !f.startsWith('.cardcrew/')); // the launcher copy is ours
      const hidden = allowed.filter((f) => existsSync(path.join(dir, f)) && !lstatSync(path.join(dir, f)).isDirectory() && !changed.includes(f) && this.g('ls-tree', '--name-only', start, '--', f) === ''); const mine = [...changed.filter((f) => inside(allowed, f)), ...hidden], left = changed.filter((f) => !inside(allowed, f));
      if (!mine.length) return this.g('diff', '--name-only', base, start) ? { ok: true, sha: start, files: [], left } : { ok: false, why: 'nothing', left };
      own('add', '-A', '-f', '--', ...mine.map((f) => ':(literal)' + f)); const sha = own('commit-tree', own('write-tree').trim(), '-p', start, '-m', message).trim(); const odd = this.odd(start, sha); if (odd.length) return { ok: false, why: 'link', files: odd, left };
      if (!this.g('diff', '--name-only', base, sha)) return { ok: false, why: 'nothing', left }; return { ok: true, sha, files: mine, left };
    } finally { rmSync(idx, { force: true }); }
  }
  /** What a commit changes: path and kind. */
  changes(start, sha) { const p = nul(raw(['--git-dir', this.dir, 'diff-tree', '-r', '--raw', '--no-renames', '-z', start, sha])); const out = []; for (let i = 0; i < p.length; i += 2) out.push({ mode: p[i].split(' ')[1], file: p[i + 1] }); return out; }
  odd(start, sha) { return this.changes(start, sha).filter((x) => ['120000', '160000'].includes(x.mode)).map((x) => x.file); }
  /** Everything that `want` needs and `have` does not contain yet. */
  pack(want, have = []) { return raw(['--git-dir', this.dir, 'pack-objects', '--revs', '--stdout', '--thin', '-q'], { bytes: true, input: Buffer.from([want, ...have.filter(Boolean).map((h) => '^' + h)].join('\n') + '\n') }); }
  unpack(bytes) { raw(['--git-dir', this.dir, 'index-pack', '--stdin', '--fix-thin', '--strict'], { input: bytes, bytes: true }); }
  /** A commit that came from the other PC. The main PC trusts nothing but the files: it looks at every path again and writes the commit itself. */
  accept(sha, start, allowed, message, when = '') {
    if (sha === start) return { ok: true, sha }; if (!this.has(sha)) return { ok: false, why: 'missing' }; const parents = this.g('rev-list', '--parents', '-n', '1', sha).split(' ').slice(1); if (parents.join() !== start) return { ok: false, why: 'other start' };
    const c = this.changes(start, sha), out = c.filter((x) => !inside(allowed, x.file)).map((x) => x.file); if (out.length) return { ok: false, why: 'not on the card', files: out }; const odd = this.odd(start, sha); if (odd.length) return { ok: false, why: 'link', files: odd };
    const own = raw(['--git-dir', this.dir, 'commit-tree', `${sha}^{tree}`, '-p', start, '-m', message], { env: when ? { GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } : {} }).trim(); return { ok: true, sha: own };
  }
}
