// The words of a planning job: a goal, a stage, a repair, a stopped card, a broken project.
import { short } from '../../shared/texts.ts';
import { list, numbered, planFile, run, runThis, type Others } from './common.ts';
import { CUT } from './how-to-cut.ts';

interface Note {
  who: string;
  text: string;
}
/** What the job is about. */
export type PlanAbout =
  | { kind: 'goal'; goal: string; prototype: boolean; pictures: string[] }
  | {
      kind: 'stage';
      goal: string;
      stage: string;
      /** The stage right after the prototype, and whether the owner has tried that. */
      first: boolean;
      tried: boolean;
      /** What the owner wants changed first. */
      wish: string;
      later: string[];
      notes: (Note & { card: string })[];
    }
  /** by: the chat that found it. '': the owner. */
  | { kind: 'feature'; id: string; title: string; by: string; text: string; pictures: string[] }
  | { kind: 'report'; text: string; pictures: string[] }
  | { kind: 'repair'; output: string }
  | { kind: 'card'; card: { id: string; feature: string } & Record<string, unknown>; why: Note[] };

/** What a planner has to know in every job. */
export interface PlanScene {
  /** The full path of the project. */
  project: string;
  check: string;
  /** How the owner's PC writes numbers, dates and lists. */
  writes: string;
  /** Plans count without a yes. */
  away: boolean;
  /** The last plan for this job was sent back, and lies in the file. */
  again: boolean;
  /** What the owner said about it. */
  answer: string;
  ideas: { id: number; text: string }[];
  finished: { id: string; title: string; run: string; expect: string }[];
  open: { id: string; title: string; state: string; change: string[] }[];
  /** Long files, with their length. */
  long: string[];
  /** Card numbers in use. */
  ids: string[];
  /** Names of modules in use. */
  modules: string[];
  /** What reviewers have seen since the last plan, though it belonged to no card of theirs. */
  elsewhere: (Note & { card: string })[];
  /** Chats that can build, this one too. 0: not said. 1: the others have not joined yet. */
  builders: number;
}

const NO_CHECK =
  'This project has no check yet. Add "check" to your plan: one command that tests the whole project, such as npm test. One small first card creates what it needs, and all others wait for it. Leave "check" out if only reading can judge the project.';
const ALONE = 'The crew is not complete yet, so plan for 4 chats that build at the same time.';
const AWAY =
  'Your user is away, and your plan counts without a yes. Plan only what your user asked for. Leave setup, check and start as they are. A card that needs new packages or another protected file waits until your user is back, so let as little as possible depend on it.';
const PROTOTYPE =
  'If the whole goal fits into about 8 cards, plan all of it. If not, plan only the first stage, a prototype: the smallest version that works from start to finish, usually 3 to 8 cards, real code that the rest grows on. Its first card already makes something that runs and can be looked at. Let later things be added as new files, such as one file per command or page that the program finds by itself. Write the rest of what your user asked for under "later", one line per stage. Your user tries the prototype before you plan the next stage.';
const NO_PROTOTYPE =
  'Your user wants no prototype. Plan the whole goal, at most about 40 cards. If it is bigger, write the rest of what your user asked for under "later", one line per stage.';
const OWN_FILES = 'Give each feature its own test file. Change the guide only where it would become wrong.';

/** What is there already, and what the owner's PC is like. */
function around({ check, finished, open, long, ids, modules, writes, away, ideas, elsewhere, builders }: PlanScene, others: Others): string {
  const numbers = ids.length ? `Card numbers in use: ${ids.join(', ')}. Write only new cards, with new numbers.` : '',
    parted = modules.length ? `Modules so far: ${modules.join(', ')}. Use these names again where they fit.` : '',
    parts = [
      check ? `The project's check is: ${check}. It runs before every card is added to the project.` : NO_CHECK,
      ...(builders
        ? [
            `${builders > 1 ? `${builders} chats can build at the same time.` : ALONE} Plan about one big card for each of them, two at most, and let as many as possible start together.`,
          ]
        : []),
      ...(finished.length
        ? [
            `Finished features. Their proofs run again before every merge:\n${finished.map((f) => `  ${f.id} (${f.title}): ${f.run}\n    must show: ${f.expect}`).join('\n')}\nIf your plan changes one of them, name it again under "features": the same id, a new finish card and a new proof.`,
          ]
        : []),
      ...(open.length
        ? [
            `Cards that are not finished:\n${list(open.map((card) => `${card.id} ${card.title}: ${card.state}, changes ${card.change.join(', ')}`))}\nA new card may take over one that is stopped or not started, with "replaces": "C04". If nobody needs such a card any more, write "drop": ["C05"]. Leave the others as they are.`,
          ]
        : []),
      ...(long.length || numbers || parted ? [[long.length ? `Long files: ${long.join(', ')}` : '', numbers, parted].filter(Boolean).join('\n')] : []),
      ...(elsewhere.length
        ? [
            `Reviewers saw this, and it belonged to no card of theirs. If it is still wrong, let a card repair it.\n${elsewhere.map(({ card, who, text }) => others(`${card} (${who}): ${text}`)).join('\n')}`,
          ]
        : []),
      ...(ideas.length
        ? [
            `Your user wrote down these ideas. Answer each one under "ideas": "included" with its cards, or "later" or "no" with a reason. Take in only what fits this plan.\n${ideas.map(({ id, text }) => others(`${id}: ${text}`)).join('\n')}\nAn answer looks like this: {"id": ${ideas[0]!.id}, "answer": "included", "cards": ["C01"]} or {"id": ${ideas[0]!.id}, "answer": "later", "why": "..."}.`,
          ]
        : []),
      ...(away ? [AWAY] : []),
      writes,
    ];
  return parts.map((part) => `\n\n${part}`).join('');
}

export function planText(me: string, about: PlanAbout, scene: PlanScene, others: Others): string {
  const { project, again } = scene,
    file = planFile(me),
    answered = scene.answer ? `\n\nYour user read your last plan and answers:\n${others(scene.answer)}` : '',
    still = '\nYour last plan is still in the file.',
    answer = answered ? answered + still : again ? `\n${still} It was written for other words of your user, so go through it once more.` : '',
    shown = (names: string[]): string => (names.length ? `\nPictures: ${names.map((name) => `.cardcrew/pictures/${name}`).join(', ')}` : '');
  const text = ((): string => {
    switch (about.kind) {
      case 'goal':
        return `You are the planner. Turn a goal into cards for several chats at once.

The goal, from your user:
${others(about.goal)}${shown(about.pictures)}${answer}

Read the project in ${project} first. Do not change it.

${about.prototype ? PROTOTYPE : NO_PROTOTYPE}

Write the plan into ${file}.${again ? '' : ' It already holds an example of the format. Replace it.'}`;
      case 'stage': {
        const { first, tried, goal, stage, wish, later, notes } = about;
        const when = first
          ? tried
            ? 'Your user has tried the prototype.'
            : 'The prototype is built, and your user goes on without trying it.'
          : 'The last stage is nearly built.';
        return `${when} Plan the next stage.

The whole goal, from your user:
${others(goal)}
This stage:
${others(stage)}${wish ? `\nWhat your user wants changed or added first:\n${others(wish)}` : ''}${later.length ? `\nWhat comes after it:\n${others(later.join('\n'))}` : ''}${answer}

Read the project in ${project} before you plan, and do not change it. Plan from what is really there, not from an earlier plan. A stage has at most about 40 cards. A small one is fine. Let as many as possible start at once.
${OWN_FILES}
Then write the plan into ${file}.${again ? '' : ' It holds an example of the format and already lists under "later" what comes after this stage. Keep these lines, or change them if the goal needs it.'}${notes.length ? `\n\nWhat the chats wrote down while they built it:\n${notes.map((note) => others(`${note.card} (${note.who}): ${note.text}`)).join('\n')}` : ''}`;
      }
      case 'feature': {
        const { id, title, by, pictures } = about,
          who = by || 'your user';
        return `${by || 'Your user'} tried the feature "${title}" and it does not work.

What ${who} says:
${others(about.text)}${shown(pictures)}${answer}

First find the cause in ${project}: do what ${who} did, see it happen, and look for the place. Do not change anything there.
Then write only new cards into ${file}, in the usual format: {"features": [{"id": "${id}", "title": "${title}", "finish": "<the last new card>", "try": { ... }}], "cards": [ ... ]}. The card that repairs it needs "bug" (rule 14). The new finish card needs a proof that fails today and passes when the problem is gone.
${OWN_FILES}`;
      }
      case 'report':
        return `Your user reports a problem.

What your user says:
${others(about.text)}${shown(about.pictures)}${answer}

Find the cause yourself first. Name the feature that you repair again, or make a new one for the repair, with a finish card, a proof and steps to try. If your user says where to look, take it as a hint. Look in ${project}, and do not change anything there.
Then write only new cards into ${file}, in the usual format: {"features": [{"id": "...", "title": "...", "finish": "<the last new card>", "try": { ... }}], "cards": [ ... ]}. The card that repairs it needs "bug" (rule 14). The finish card needs a proof that fails today and passes when the problem is gone.
${OWN_FILES}`;
      case 'repair':
        return `The project itself is broken: its own check fails, whichever card is added. Nobody else can go on until this is repaired.

The end of the output:
${others(about.output)}${answer}

First find the cause in ${project}. Do not change anything there.
Then write one card, or a few, that repair it into ${file}: {"cards": [ ... ]}. They may wait for each other, but for no other card. They need no feature and no proof. Their check is the project's check. One of them needs "bug" (rule 14). If the cause is not in the project, for example a program that blocks a port, write no card, only {"for_owner": ["what your user has to do"]}.`;
      case 'card': {
        const { card, why } = about;
        return `Card ${card.id} is stopped and needs your decision.

Why it stopped:
${why.map((note) => others(`${note.who}: ${note.text}`)).join('\n')}

The card as it is:
${others(JSON.stringify(card, null, 1))}${answer}

Look at the project in ${project}. Then write only new cards into ${file}, in the same format: {"cards": [ ... ]}. The card that takes over says "replaces": "${card.id}" and gets the saved work. You can give it other files, split it into several cards, or change what "done" means if the card asked for something wrong. If nobody needs the card any more, write {"drop": ["${card.id}"]}. Keep the feature "${card.feature}".`;
      }
    }
  })();
  // Who looks for a cause must see the same as the checks.
  const see = ['feature', 'report', 'repair'].includes(about.kind) ? `\n\nTo run something there: ${runThis(me)}` : '';
  return `PLAN JOB for ${short(me)}. ${text}${see}${around(scene, others)}

${CUT}

Send it: ${run('plan', me)}`;
}

export const refused = (me: string, problems: string[]): string =>
  `The plan is not ready yet:\n${numbered(problems)}\nChange ${planFile(me)}, then run: ${run('plan', me)}`;
/** Only questions. The same file sent once more goes through. */
export const questioned = (me: string, warnings: string[]): string =>
  `Not sent yet. Look at these once more:\n${numbered(warnings)}\nIf they are right as they are, run the same command again. If not, change ${planFile(me)} first.\nNow run: ${run('plan', me)}`;
