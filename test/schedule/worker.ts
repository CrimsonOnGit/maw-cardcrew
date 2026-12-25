// Plays one made-up project after the other until all of them are done. Several of these run side by side.
import { parentPort, workerData } from 'node:worker_threads';
import { night } from './night.ts';
import { play } from './play.ts';

const { next, projects, nights, steps } = workerData as { next: Int32Array; projects: number; nights: number; steps: number };
const counts: Record<string, number> = {},
  failed: string[] = [];
for (let n = Atomics.add(next, 0, 1); n < projects + nights && failed.length < 3; n = Atomics.add(next, 0, 1)) {
  const seed = n < projects ? n + 1 : n - projects + 1,
    isNight = n >= projects;
  try {
    for (const [what, times] of Object.entries(await (isNight ? night(seed) : play(seed, steps)))) counts[what] = (counts[what] ?? 0) + times;
  } catch (error) {
    failed.push(`${isNight ? 'NIGHT=1 ' : ''}node test/schedule/main.ts ${seed} ${seed}\n${(error as Error).stack?.slice(0, 1500)}`);
  }
}
parentPort!.postMessage({ counts, failed });
