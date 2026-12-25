// Chance for the random test. Everything follows from the seed.

const FOLDERS = ['src', 'src/ui', 'src/api', 'docs', 'Src/UI/panel'];
const FILES = ['a.ts', 'b.ts', 'C.ts', 'index.ts', 'x/y.ts'];

/** The same numbers for the same seed, on every PC. */
export function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Dice {
  readonly random: () => number;
  #numbers = 0;

  constructor(seed: number) {
    this.random = randomFrom(seed);
  }
  chance(p: number): boolean {
    return this.random() < p;
  }
  below(n: number): number {
    return Math.floor(this.random() * n);
  }
  pick<T>(items: readonly T[]): T {
    return items[this.below(items.length)]!;
  }
  number(): number {
    return this.#numbers++;
  }
  aFile(): string {
    return `${this.pick(FOLDERS)}/${this.pick(FILES)}`;
  }
  aPath(): string {
    return this.chance(0.2) ? this.pick(FOLDERS) : this.aFile();
  }
}
