// The apps in which chats run, as far as MAW Cardcrew has to know them.

/** So many seconds one command may wait for a job. Some apps end a command that takes longer. */
const WAITS: Record<string, number> = { 'Claude Code': 100, OpenCode: 100, 'Kilo Code': 100, Freebuff: 240 };
const SHORT = 18;

/** cut: the app has ended the last wait of this chat, whatever it is said to allow. */
export const waits = (app: string, cut = false): number => (cut || !Object.hasOwn(WAITS, app) ? SHORT : WAITS[app]!);
