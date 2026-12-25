// Runs some seeds by hand: node test/schedule/main.ts 1 50. With NIGHT=1 it plays nights without the owner.
import { night } from './night.ts';
import { play } from './play.ts';

const [from = 1, to = 20, steps = 200] = process.argv.slice(2).map(Number),
  all: Record<string, number> = {},
  start = Date.now();
let failed = 0;
for (let seed = from; seed <= to; seed++) {
  try {
    for (const [what, n] of Object.entries(await (process.env.NIGHT ? night(seed) : play(seed, steps)))) all[what] = (all[what] ?? 0) + n;
  } catch (error) {
    failed++;
    console.log(`seed ${seed}: ${(error as Error).stack?.slice(0, failed > 1 ? 300 : 6000)}`);
    if (failed >= 5) break;
  }
}
console.log(`${to - from + 1} projects in ${((Date.now() - start) / 1000).toFixed(1)} s, ${failed} failed`);
if (process.env.SHOW) for (const [what, n] of Object.entries(all).sort((a, b) => b[1] - a[1])) console.log(String(n).padStart(8), what);
