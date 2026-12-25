// THROWAWAY. What Windows does differently: which shell runs a command, which variables a program needs, and how a command ends together with everything it started.
import { execFileSync, spawn } from 'node:child_process'; import { existsSync, realpathSync } from 'node:fs'; import path from 'node:path'; import os from 'node:os';
export const WIN = process.platform === 'win32';
/** One command text has to work on both systems, so on Windows this is the sh.exe that comes with Git. bin/sh.exe is only a door to usr/bin/sh.exe: it is gone at once, and with it the trace to what the command started. So the real one is started, and it gets the folders with cat, ls and grep in its path. */
const own = WIN ? path.resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8', windowsHide: true }).trim(), '../..') : '', usr = path.resolve(own, '../usr/bin');
export const SH = WIN ? path.join(usr, 'sh.exe') : 'sh'; if (WIN && !existsSync(SH)) throw new Error(`The sh.exe of Git for Windows was not found at ${SH}.`);
const TOOLS = WIN ? `${path.join(own, 'bin')};${usr};` : '';
const NAMES = ['PATH', 'PATHEXT', 'SystemRoot', 'SystemDrive', 'ComSpec', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'ProgramFiles', 'ProgramData', 'LANG', 'TZ'];
/** All that a check gets to see. */
export const checkEnv = () => ({ ...Object.fromEntries(NAMES.filter((n) => process.env[n] !== undefined).map((n) => [n, process.env[n]])), PATH: TOOLS + process.env.PATH, CI: '1' });
/** Ends a command and its children. It must have been started with detached: !WIN. */
export const endTree = (pid) => { try { if (WIN) execFileSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore', windowsHide: true }); else process.kill(-pid, 'SIGKILL'); } catch { /* it had already ended */ } };
/** Ends what a command left behind, also when the command itself is already gone: Windows still remembers who started whom. since: only younger programs, because Windows gives numbers out again. */
export const endAll = (pid, since) => new Promise((ok) => { if (!WIN) { endTree(pid); return ok(); }
  const ps = `$t=[DateTimeOffset]::FromUnixTimeMilliseconds(${since - 1000}).LocalDateTime; $all=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate | Where-Object { $_.CreationDate -ge $t }; $ids=@(${pid}); do { $new=@($all | Where-Object { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | ForEach-Object ProcessId); $ids+=$new } while ($new.Count); $all | Where-Object { $ids -contains $_.ProcessId } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  const k = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore', windowsHide: true }); k.on('close', () => ok()); k.on('error', () => ok()); });
export const slash = (p) => p.replaceAll('\\', '/');
export const temp = () => realpathSync.native(os.tmpdir());
/** Runs one command of the project. After the limit it is ended with everything it started, and nobody waits for a program that survives. */
export const runOnce = (cmd, dir, limit) => new Promise((ok) => {
  const p = spawn(SH, ['-c', cmd], { cwd: dir, env: checkEnv(), detached: !WIN, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); let out = '', over = false, late = false; const since = Date.now();
  const done = (r) => { if (over) return; over = true; clearTimeout(t); p.stdout.destroy(); p.stderr.destroy(); ok(r); };
  const t = setTimeout(async () => { late = true; await endAll(p.pid, since); done({ ok: false, out: out + '\n(took too long)' }); }, limit * 1000);
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d)); p.on('error', (x) => done({ ok: false, out: String(x) }));
  const result = (c) => ({ ok: c === 0, out: out || `exit ${c}` }); p.on('close', (c) => { if (!late) done(result(c)); }); p.on('exit', (c) => setTimeout(async () => { if (over || late) return; await endAll(p.pid, since); done(result(c)); }, 1500)); // the command is over, but something it started is not: end that too, or it keeps its port and its folder
});
