// Windows only: holds a command together with everything it starts, so that all of it can be ended at once.
// Without this, a program whose starter has ended cannot be found again, and it keeps its port and its folder.
// The keeper is a small PowerShell program that puts each command into a Windows job. If MAW Cardcrew ends or crashes, the keeper ends, and with it every job.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Socket } from 'node:net';

const PROGRAM = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;
public static class Jobs {
  [DllImport("kernel32.dll")] static extern IntPtr CreateJobObject(IntPtr security, IntPtr name);
  [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int kind, byte[] data, int size);
  [DllImport("kernel32.dll")] static extern bool QueryInformationJobObject(IntPtr job, int kind, byte[] data, int size, IntPtr used);
  [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll")] static extern bool TerminateJobObject(IntPtr job, uint code);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint rights, bool inherit, int id);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  static Dictionary<int, IntPtr> jobs = new Dictionary<int, IntPtr>();
  public static string Add(int id) {
    IntPtr job = CreateJobObject(IntPtr.Zero, IntPtr.Zero);
    IntPtr process = OpenProcess(0x0101, false, id); // may be ended, may be put into a job
    byte[] limits = new byte[IntPtr.Size == 8 ? 144 : 112];
    limits[17] = 0x20; // end everything in the job when nobody holds it any more
    bool held = SetInformationJobObject(job, 9, limits, limits.Length) && AssignProcessToJobObject(job, process);
    CloseHandle(process);
    if (held) jobs[id] = job; else CloseHandle(job);
    return held ? "yes" : "no";
  }
  public static string End(int id) {
    IntPtr job;
    if (!jobs.TryGetValue(id, out job)) return "no";
    TerminateJobObject(job, 1);
    byte[] counts = new byte[48];
    for (int n = 0; n < 200; n++) {
      QueryInformationJobObject(job, 1, counts, counts.Length, IntPtr.Zero);
      if (BitConverter.ToInt32(counts, 40) == 0) break; // still running
      Thread.Sleep(10);
    }
    CloseHandle(job);
    jobs.Remove(id);
    return "yes";
  }
}
'@
while ($line = [Console]::In.ReadLine()) {
  $what, $id = $line.Split(' ')
  if ($what -eq 'add') { [Jobs]::Add([int]$id) } else { [Jobs]::End([int]$id) }
}`;
/** Some PCs do not allow such a program. Then it ends at once, or never answers. A slow PC that has a lot to do needs some 20 seconds for its start. */
const PATIENCE = 60_000;

class Keeper {
  readonly process: ChildProcess;
  /** It has answered at least once, so this PC allows it. */
  works = false;
  over = false;
  readonly #open: ((answer: boolean) => void)[] = [];

  constructor() {
    const folder = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0');
    this.process = spawn(path.join(folder, 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', PROGRAM], {
      cwd: folder, // not the project, or nobody could rename its folder
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const end = (): void => {
      this.over = true;
      for (const answer of this.#open.splice(0)) answer(false);
    };
    this.process.on('error', end).on('exit', end);
    this.process.stdin!.on('error', () => {}); // it has ended
    createInterface(this.process.stdout!).on('line', (line) => {
      this.works = true;
      this.#open.shift()?.(line === 'yes');
      this.#rest();
    });
  }

  async ask(question: string): Promise<boolean> {
    if (this.over) return false;
    let patience: NodeJS.Timeout | undefined;
    const answer = new Promise<boolean>((done) => {
      this.#open.push(done);
      patience = setTimeout(() => this.process.kill(), PATIENCE);
    });
    this.#rest();
    this.process.stdin!.write(`${question}\n`);
    return answer.finally(() => clearTimeout(patience));
  }

  /** While nobody asks, the keeper does not stop MAW Cardcrew from ending. */
  #rest(): void {
    for (const part of [this.process, this.process.stdin as Socket, this.process.stdout as Socket]) {
      if (this.#open.length) part.ref();
      else part.unref();
    }
  }
}

let keeper: Keeper | undefined,
  allowed = true;

/** Ends everything that is held. false: the keeper itself was ended from outside, and with it everything that it held. */
export type EndAll = () => Promise<boolean>;

/** null: it cannot be held. */
export async function hold(id: number): Promise<EndAll | null> {
  if (keeper?.over) {
    allowed = keeper.works;
    keeper = undefined;
  }
  if (!allowed) return null;
  const mine = (keeper ??= new Keeper());
  return (await mine.ask(`add ${id}`)) ? () => mine.ask(`end ${id}`) : null;
}

/** For the tests. */
export const keeperId = (): number | undefined => keeper?.process.pid;
