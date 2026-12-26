// The apps in which chats run, as far as MAW Cardcrew has to know them.

/** So many seconds one command may wait for a job. Some apps end a command that takes longer. */
const WAITS: Record<string, number> = { 'Claude Code': 100, OpenCode: 100, 'Kilo Code': 100, Freebuff: 240 };
const SHORT = 18;
/** Apps that end a command after a moment, unless the command names a longer time itself. */
const NEED_A_LIMIT = new Set(['Freebuff']);
export const needsLimit = (app: string): boolean => NEED_A_LIMIT.has(app);

/** cut: the app has ended the last wait of this chat, whatever it is said to allow. */
export const waits = (app: string, cut = false): number => (cut || !Object.hasOwn(WAITS, app) ? SHORT : WAITS[app]!);

/** So many chats an app allows at once on one account, as far as it says so. */
const MOST: Record<string, Record<string, number>> = { Freebuff: { free: 5, paid: 8 } };
/** 0: nobody knows. */
export const most = (app: string, plan: string): number => (Object.hasOwn(MOST, app) ? (MOST[app]![plan] ?? 0) : 0);
