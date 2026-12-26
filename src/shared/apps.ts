// The apps in which chats run, as far as MAW Cardcrew has to know them.

/** In the order in which the owner sees them. */
export const APPS = ['Claude Code', 'OpenCode', 'Kilo Code', 'Copilot CLI', 'Freebuff', 'Codex', 'Another app'];

/** What the owner changes in an app so that it does not ask before each command. do: '' if nothing is needed. text: something to copy. */
const SETTINGS: Record<string, { do: string; text: string }> = {
  'Claude Code': {
    do: 'Put this into the file .claude/settings.local.json in your project:',
    text: '{"permissions": {"allow": ["Bash(./.cardcrew/crew:*)"]}}',
  },
  OpenCode: {
    do: 'Put this into your own settings file of OpenCode:',
    text: '"permission": {"bash": {"*": "ask", "./.cardcrew/crew *": "allow"}}',
  },
  'Kilo Code': { do: 'Open Settings, Auto-Approve, Manage Auto-Approve Rules, and add:', text: './.cardcrew/crew' },
  'Copilot CLI': { do: 'Start it with:', text: "copilot --allow-tool='shell(./.cardcrew/crew:*)'" },
  Freebuff: { do: '', text: '' },
};
export const settingOf = (app: string): { do: string; text: string } =>
  Object.hasOwn(SETTINGS, app) ? SETTINGS[app]! : { do: 'If your app can do that, allow this command:', text: './.cardcrew/crew' };

/** What the owner pastes into a chat. */
export const joinLine = (role: 'crew' | 'planner', code: string): string =>
  `${role === 'planner' ? 'Plan for' : 'Join'} my crew: run \`./.cardcrew/crew join ${code}\` in the terminal, then do exactly what it tells you until it says you are done.`;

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
