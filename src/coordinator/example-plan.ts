// What the file of a planner holds at the beginning: a small plan that shows the format.
import { isDeepStrictEqual } from 'node:util';

const PLAN = {
  features: [
    {
      id: 'cli',
      title: 'Command line',
      finish: 'C03',
      try: {
        say: 'Convert 5 km to m. It shows 5000 m.',
        run: 'node cli.js 5 km m',
        steps: ['Run node cli.js 5 km m. It shows 5000 m.', 'Run node cli.js 5 km xx. It says that it does not know xx.'],
      },
    },
  ],
  for_owner: [],
  cards: [
    {
      id: 'C01',
      title: 'Length converter',
      feature: 'cli',
      module: 'Converters',
      goal: 'Convert lengths between km, m and cm.',
      context: 'Lengths are what people convert most.',
      change: ['lib/length.js', 'test/length.test.js'],
      rely_on: [],
      after: [],
      done_when: ["convert(5, 'km', 'm') returns 5000", 'an unknown unit throws an Error that names the unit'],
      check: 'node --test test/length.test.js',
    },
    {
      id: 'C02',
      title: 'Weight converter',
      feature: 'cli',
      module: 'Converters',
      goal: 'Convert weights between t, kg and g.',
      context: 'Cooks and travellers need weights.',
      change: ['lib/weight.js', 'test/weight.test.js'],
      rely_on: [],
      after: [],
      done_when: ["convert(2, 'kg', 'g') returns 2000", 'an unknown unit throws an Error that names the unit'],
      check: 'node --test test/weight.test.js',
    },
    {
      id: 'C03',
      title: 'Wire the command line',
      feature: 'cli',
      module: 'Command line',
      goal: 'Make both converters usable from the command line.',
      context: 'Without it nobody can use the converters.',
      change: ['cli.js', 'test/cli.test.js'],
      rely_on: ['lib/length.js', 'lib/weight.js'],
      after: ['C01', 'C02'],
      done_when: ['node cli.js 5 km m prints exactly: 5000 m', 'node cli.js 5 km xx exits with code 1 and names xx'],
      check: 'node --test test/cli.test.js',
      proof: {
        run: 'node cli.js 5 km m',
        expect: '5000 m',
      },
    },
  ],
};

/** later: what the goal still has to come. null: a plan that only repairs, or that changes one card, starts empty. */
export const planFileFor = (later: string[] | null): string => `${JSON.stringify(later ? { ...PLAN, shared: [], later } : { cards: [] }, null, 2)}\n`;

/** The planner has sent back what it was given. */
export function isExample(text: string): boolean {
  try {
    return isDeepStrictEqual((JSON.parse(text.replace(/^\ufeff/, '')) as { cards?: unknown }).cards, PLAN.cards);
  } catch {
    return false;
  }
}
