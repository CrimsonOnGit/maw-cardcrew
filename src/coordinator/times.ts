/** How long things may take, in seconds. */
export const MINUTE = 60;
export const HOUR = 60 * MINUTE;

export const TIMES = {
  /** A job without a sign of work goes back. */
  quiet: 20 * MINUTE,
  /** If the files of a silent chat cannot be read, its card waits for so long. */
  unread: 10 * MINUTE,
  /** A chat counts as online after its last command. */
  online: 30 * MINUTE,
  /** It will ask again by itself: a chat that waits asks at least this often. */
  listening: 2 * MINUTE,
  /** After so long without a sign of work the page says so beside the chat, and after the second time the owner is asked to look at it. */
  still: 5 * MINUTE,
  look: 10 * MINUTE,
  /** A chat that has said nothing for so long is not expected back. */
  left: 12 * HOUR,
  /** A card that waits for a file gets it next. */
  patience: 15 * MINUTE,
  /** A chat without a job is told to stop. */
  park: 3 * HOUR,
  /** A gap between two looks at the clock: the PC slept. */
  asleep: 90,
  /** Another PC without a report is away. */
  pcAway: 2 * MINUTE,
  /** The owner hears about a PC that is away. */
  pcMissed: 5 * MINUTE,
  /** A broken `main` is tested again. */
  testAgain: 10 * MINUTE,
  /** So long may the check run, and a proof, unless the project sets other limits. */
  check: 15 * MINUTE,
  proof: 2 * MINUTE,
  /** The owner hears about a card that one chat has had for so long. */
  slow: 2 * HOUR,
  joinCode: 12 * HOUR,
  /** The browser may be slow to open. */
  ticket: 10 * MINUTE,
};

export const LIMITS = {
  /** Failed rounds until a card is stopped. */
  fails: 3,
  /** Failed checks until a try ends. */
  checks: 5,
  /** Extra files for one card. */
  extra: 3,
  /** Jobs in a row without a result until a chat is told to stop. */
  lost: 3,
  /** Chats that give a card back until the planner gets it. */
  givenBack: 2,
  /** Faults in a row that chats find in one feature until the owner decides. */
  faults: 3,
  /** How often a stopped card is cut anew while the owner is away. */
  recuts: 2,
  /** Ideas that a planner gets at once, and letters of one idea. */
  ideas: 20,
  ideaLength: 500,
};
