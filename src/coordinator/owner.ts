// What the buttons of the owner's page do. Whatever the owner answers belongs to what the page has shown: if that has changed meanwhile, nothing happens.
import type { Folder } from '../shared/folder.ts';
import type { Engine, FeatureRow } from './engine.ts';
import type { HandIns } from './hand-ins.ts';
import type { Codes } from './keys.ts';
import type { Line } from './line.ts';
import { joinLine, most, settingOf } from '../shared/apps.ts';
import { planPage } from './plan-page.ts';
import type { Packages } from './packages-here.ts';
import type { Setup } from './setup.ts';
import { UNKNOWN, type CardRow, type Code, type Result } from './rows.ts';
import { laterOf } from './rules/goals.ts';
import { waitingPlan } from './rules/plans.ts';
import { LIMITS } from './times.ts';
import type { Vault } from '../shared/vault.ts';
import { cardPage } from './card-page.ts';
import { keepPictures } from './pictures.ts';
import type { Tryout } from './tryout.ts';
import type { Work } from './watch.ts';

type Fields = Record<string, unknown>;
type Refusal = Code | 'EMPTY' | 'UNREAD' | 'PICTURE';
export type Done = { ok: true; id?: number; folder?: Folder; note?: string } | { ok: false; code: Refusal; text: string; problems?: string[] };
export type Actions = Record<string, (body: Fields) => Done | object | Promise<Done>>;

export interface OwnerParts {
  engine: Engine;
  line: Line;
  hand: HandIns;
  codes: Codes;
  setup: Setup;
  tryout: Tryout;
  packages: Packages;
  vault: Vault;
  /** The folder beside the project's store. */
  state: string;
  /** The project folder, as the system writes it. */
  root: string;
  /** Seconds. */
  now: () => number;
  /** The files of a chat on this PC, as a commit. null: they cannot be read right now. */
  save: (card: string, round: number) => Promise<Work | null>;
  /** The merge line and the page look again. */
  changed: () => void;
}

const CHANGED = 'This has changed in the meantime. The page now shows how it stands.';
const WORDS: Partial<Record<Refusal, string>> = {
  EMPTY: 'Please write something first.',
  TOO_MANY: `What you save for later can have ${LIMITS.ideaLength} letters at most.`,
  NEEDED: 'The plan needs this card, so it cannot be dropped alone. Write a new request instead.',
  LANDING: 'This card is being tested for the project right now, so it is too late.',
  PROBLEMS: 'The plan no longer fits to what was built meanwhile. It went back to the planner.',
  BUSY: 'The project is being tested right now. Wait until that is over.',
  BEHIND: 'Your folder is not up to date yet, so the packages cannot be installed. “Your folder” under “Needs you” says why.',
  UNREAD: 'The files of this card cannot be read right now. Another program may hold them open. Try again in a minute.',
};
const no = (code: Refusal, problems?: string[]): Done => ({ ok: false, code, text: WORDS[code] ?? CHANGED, ...(problems ? { problems } : {}) });
const said = (result: Result): Done => (result.ok ? result : no(result.code, result.problems));

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const number = (value: unknown): number => (Number.isSafeInteger(value) ? (value as number) : -1);
const files = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.map((file) => text(file).replaceAll('\\', '/')).filter(Boolean))] : []);
/** The answers of a form, one line each. */
const lines = (answers: [string, unknown][]): string =>
  answers
    .filter(([, answer]) => text(answer))
    .map(([question, answer]) => `${question}: ${text(answer)}`)
    .join('\n');

export function ownerActions(parts: OwnerParts): Actions {
  const all: Actions = { ...requests(parts), ...plans(parts), ...cards(parts), ...crew(parts), ...project(parts), ...tries(parts) };
  return Object.fromEntries(
    Object.entries(all).map(([name, action]) => [
      name,
      async (body: Fields) => {
        const done = await action(body);
        parts.changed();
        return done;
      },
    ]),
  ) as Actions;
}

function requests({ engine, state, now }: OwnerParts): Actions {
  const written = (body: Fields, work: (words: string) => Done): Done => (text(body.text) ? work(text(body.text)) : no('EMPTY'));
  return {
    request: async ({ text: words, prototype, pictures }) => {
      if (!text(words)) return no('EMPTY');
      const kept = await keepPictures(state, pictures);
      return typeof kept === 'string'
        ? { ok: false, code: 'PICTURE', text: kept }
        : { ok: true, id: engine.request(text(words), prototype !== false, now(), kept) };
    },
    'request/change': (body) => written(body, (words) => said(engine.changeRequest(number(body.id), words, now()))),
    'request/drop': ({ id }) => said(engine.dropRequest(number(id), now())),
    report: async ({ text: words, feature, pictures }) => {
      if (!text(words)) return no('EMPTY');
      const kept = await keepPictures(state, pictures);
      if (typeof kept === 'string') return { ok: false, code: 'PICTURE', text: kept };
      return said(engine.report(text(words), kept, text(feature), now()));
    },
    feature: ({ feature, round, works, did, expected, happened }) => {
      const built = engine.db.one<FeatureRow>('select * from features where id = ?', text(feature));
      if (built?.round !== number(round)) return no('STALE');
      if (works === true) return said(engine.feature(built.id, true, '', now()));
      const words = lines([
        ['What I did', did],
        ['What I expected', expected],
        ['What happened', happened],
      ]);
      return words ? said(engine.feature(built.id, false, words, now())) : no('EMPTY');
    },
    stage: (body) => said(engine.nextStage(number(body.goal), text(body.text), now())),
    'later/drop': ({ goal, line, text: words }) =>
      laterOf(engine.db, number(goal))[number(line)] === words ? said(engine.dropLater(number(goal), number(line), now())) : no('STALE'),
    'later/end': ({ goal }) => said(engine.dropLater(number(goal), null, now())),
    'idea/add': (body) => written(body, (words) => said(engine.idea(words, now()))),
    'idea/drop': ({ id }) => said(engine.dropIdea(number(id), now())),
    'idea/open': ({ id }) => said(engine.openIdea(number(id), now())),
    'idea/plan': ({ ids }) => said(engine.planIdeas(Array.isArray(ids) ? ids.map(number) : [], now())),
  };
}

function plans({ engine, hand, now }: OwnerParts): Actions {
  const read = (plan: unknown): boolean => waitingPlan(engine.db)?.id === number(plan);
  return {
    /** Everything that the plan page shows. */
    plan: ({ plan }) => {
      const page = planPage(engine.db, number(plan));
      return page ? { ok: true, ...page } : no('STALE');
    },
    'plan/approve': ({ plan }) => (read(plan) ? said(engine.approvePlan(now())) : no('STALE')),
    'plan/answer': ({ plan, text: words }) => {
      if (!read(plan)) return no('STALE');
      return text(words) ? said(engine.answerPlan(text(words), now())) : no('EMPTY');
    },
    accept: async ({ plan, card, try: round }) => {
      if (plan !== undefined) return said(engine.acceptCommands(number(plan), true, now()));
      return isNow(engine, card, round) ? said(await hand.allow(text(card))) : no('STALE');
    },
    refuse: async ({ plan, card, try: round, text: words }) => {
      if (plan !== undefined) return said(engine.acceptCommands(number(plan), false, now()));
      return isNow(engine, card, round) ? said(await hand.refuse(text(card), text(words))) : no('STALE');
    },
  };
}
/** Is it still the hand-in that the owner has looked at? */
const isNow = ({ db }: Engine, card: unknown, round: unknown): boolean => db.has('select 1 from cards where id = ? and try = ?', text(card), number(round));

function cards({ engine, hand, vault, save, now }: OwnerParts): Actions {
  return {
    /** Everything that the page of a card shows. */
    card: async ({ card }) => {
      const page = await cardPage(engine.db, vault, text(card), (id) => hand.newPackages(id));
      return page ? { ok: true, ...page } : no('STALE');
    },
    judge: ({ card, try: round, works, text: words }) => {
      if (!isNow(engine, card, round)) return no('STALE');
      if (works !== true && !text(words)) return no('EMPTY');
      return said(engine.ownerJudge(text(card), works === true ? 'approve' : 'changes', text(words), now()));
    },
    'take-back': async ({ card, try: round }) => {
      if (!isNow(engine, card, round)) return no('STALE');
      const work = await workOn(engine, save, text(card));
      if (!work) return no('UNREAD');
      return isNow(engine, card, round) ? said(engine.takeBack(text(card), work.saved === UNKNOWN ? null : work.saved, now(), work.behind)) : no('STALE');
    },
    drop: ({ card }) => said(engine.drop(text(card), now())),
    'card/again': ({ card }) => said(engine.cutAgain(text(card), now())),
  };
}
/** Only what lies on this PC can be looked at. */
async function workOn({ db }: Engine, save: OwnerParts['save'], id: string): Promise<Work | null> {
  const card = db.one<CardRow>("select * from cards where id = ? and state = 'working'", id),
    here = card && db.has("select 1 from chats where id = ? and pc = ''", card.worker);
  return here ? save(id, card.try) : { saved: null };
}

function crew({ engine, codes, save, now, root }: OwnerParts): Actions {
  /** What the chat has made so far. */
  const held = async (chat: string): Promise<Work | null> => {
    const card = engine.db.one<{ card: string }>("select card from jobs where chat = ? and kind = 'work'", chat)?.card;
    return card ? workOn(engine, save, card) : { saved: null };
  };
  return {
    /** Everything that "Add a chat" shows for this app. plan: free or paid. */
    code: ({ role: given, app: name, plan, fresh }) => {
      const role = given === 'planner' ? 'planner' : 'crew',
        app = text(name),
        line = codes.line(role, app, now(), !!fresh);
      return { ok: true, ...line, text: joinLine(role, line.code), folder: root, setting: settingOf(app), most: most(app, text(plan)) };
    },
    chats: ({ app, plan }) => {
      engine.chatsUse(text(app), text(plan), now());
      return { ok: true };
    },
    'chat/gone': ({ chat }) => said(engine.chatGone(text(chat), now())),
    'chat/remove': async ({ chat }) => {
      const work = await held(text(chat));
      return work ? said(engine.removeChat(text(chat), work.saved, now())) : no('UNREAD');
    },
    'chat/out': async ({ chat }) => {
      const work = await held(text(chat));
      return work ? said(engine.chatOut(text(chat), work.saved, now())) : no('UNREAD');
    },
    pause: ({ on }) => {
      engine.pause(on === true, now());
      return { ok: true };
    },
    'away/seen': () => {
      engine.seen(now());
      return { ok: true };
    },
    alone: ({ on }) => said(engine.keepGoing(on === true, now())),
  };
}

/** The page says only which feature it is. What is opened or run stands in the plan. */
function tries({ tryout }: OwnerParts): Actions {
  return {
    'try/open': async ({ feature }) => said(await tryout.open(text(feature))),
    'try/run': async ({ feature, window }) => said(await tryout.run(text(feature), window === true)),
    'try/stop': async ({ feature }) => said(await tryout.stop(text(feature))),
    'try/folder': async ({ feature }) => said(await tryout.folder(text(feature))),
  };
}

function project({ engine, line, setup, packages, now }: OwnerParts): Actions {
  return {
    commands: ({ setup: install, check, start, protected: safe, exempt }) =>
      said(
        setup.use(
          { setup: text(install), check: text(check), start: text(start) },
          { ...(safe ? { protected: files(safe) } : {}), ...(exempt ? { exempt: files(exempt) } : {}) },
        ),
      ),
    'commands/copy': ({ files: chosen }) => said(setup.copy(files(chosen))),
    'test-main': () => {
      engine.testMain(now());
      return { ok: true };
    },
    'note-done': () => said(engine.noteDone(now())),
    'line/go': () => {
      line.go();
      return { ok: true };
    },
    'line/adopt': async () => said(await line.adopt()),
    'line/restore': async () => said(await line.restore()),
    folder: async () => ({ ok: true, folder: await line.updateFolder() }),
    'folder/setup': async () => said(await packages.install()),
    'list-done': ({ item }) => said(engine.ownerDone(number(item), now())),
  };
}
