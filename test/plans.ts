// What the tests of plans share: short ways to write cards and to join them.
import { joinPlan, readPlan, type CardState, type Joined, type Must, type Project } from '../src/shared/plan.ts';
import { readFileSync } from 'node:fs';

/** Plans as a planner might write them: with gaps, or with wrong types on purpose. */
export type Loose = Record<string, any>;

export const example: Loose = JSON.parse(readFileSync(new URL('./example-plan.json', import.meta.url), 'utf8'));
export const copy = <T>(value: T): T => structuredClone(value);
export const none: Loose = { features: [], cards: [] };

export const card = (id: string, change: string[], more: Loose = {}): Loose => ({
  id,
  title: id,
  feature: 'f',
  module: 'Part',
  goal: 'g',
  context: 'why',
  change,
  rely_on: [],
  after: [],
  done_when: ['x'],
  check: 'c',
  ...more,
});
export const PROOF = { run: 'p', expect: 'q' };
export const TRY = { say: 'Look.', run: 'p', steps: ['Look. It is there.'] };
export const BUG = { steps: 'node cli.js 5 km m', expected: '5000 m', actual: '5 m', cause: 'lib/length.js, convert()', cause_is: 'confirmed' };

/** Cards are ready unless something else is said. */
export const states =
  (some: Record<string, CardState>) =>
  (id: string): CardState =>
    some[id] ?? 'ready';
export const projectOf = (files: string[], lines: Record<string, number> = {}, more: Partial<Project> = {}): Project => ({
  files,
  ignored: [],
  lines,
  heads: {},
  ...more,
});

export const nothing: Joined = {
  whole: { features: [], cards: [] },
  news: [],
  more: [],
  drop: [],
  changes: [],
  later: null,
  owner: [],
  note: false,
  wanted: [],
  problems: [],
  warnings: [],
  approvals: [],
  guarded: [],
  commands: [],
  proposes: { setup: '', check: '', start: '' },
  ideas: [],
};

/** Reads the new plan as a file and puts it on top of the old one. */
export function joinTo(old: Loose, sent: unknown, state: (id: string) => CardState, must: Must, project: Project, atYes = false): Joined {
  const before = readPlan(JSON.stringify(old)).plan!;
  const { plan, problems } = readPlan(JSON.stringify(sent));
  return plan ? joinPlan(before, plan, state, must, project, atYes) : { ...nothing, problems };
}

export const join = (
  old: Loose,
  sent: unknown,
  state = states({}),
  must: Must = {},
  files: string[] = [],
  lines: Record<string, number> = {},
  atYes = false,
): Joined => joinTo(old, sent, state, must, projectOf(files, lines), atYes);

export const has = (result: Joined, pattern: RegExp): boolean => result.problems.some((problem) => pattern.test(problem));
