const quote = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Finds a folder in the spellings that programs use: with either slash, with doubled backslashes, as a web address, and as Git Bash writes a drive. */
function folderPattern(folder: string): string {
  const clean = folder.toWellFormed().replace(/[\\/]+$/, '');
  const drive = /^([a-z]):/i.exec(clean)?.[1];
  let pattern = drive ? `(?:${drive}:|[\\\\/]${drive}(?=[\\\\/]))` : '';
  for (const part of (drive ? clean.slice(2) : clean).split(/([\\/]+)/)) {
    if (/^[\\/]/.test(part)) pattern += '[\\\\/]+';
    else
      for (const letter of part) {
        const coded = encodeURIComponent(letter);
        pattern += coded === letter ? quote(letter) : `(?:${quote(letter)}|${coded})`;
      }
  }
  return `(?<![\\p{L}\\p{N}_.-])${pattern}(?![\\p{L}\\p{N}_-])`;
}

const COLOURS = /(?:\x1b\[|\u009b)[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b\n]*(?:\x07|\x1b\\)/g;
const BREAKS = /\r\n|[\n\r\u0085\u2028\u2029]/g;
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

const CARD_FOLDER = String.raw`\.cardcrew[\\/]+(?:work[\\/]+[A-Za-z0-9_-]+|line)[\\/]+`;
const COMMANDS = 'next|check|run|submit|need|giveback|approve|changes|plan|join|help';
/** The start of the crew command, then what belongs to it: the command, the name of a chat, and one more word if the line ends there. */
const CREW = String.raw`\.cardcrew[\\/]+crew(?:\.cmd)?(?!\.?[\w-])(?:["']?[ \t]+(?:${COMMANDS})\b(?:[ \t]+[a-z]+-[0-9a-f]{4}\b)?(?:[ \t]+[^\s'"\x60)\]]+(?=['"\x60)\]]*[ \t]*$))?)?`;

/** Text from other chats and from programs. Nothing is left out: paths inside a card folder become paths in the project, a crew command is replaced, and full names of chats become short ones. */
function tidy(text: string, names: string[], root: string): string {
  const before = root ? `(?:${folderPattern(root)}[\\\\/]+|(?:\\.[\\\\/]+)?)` : '(?:\\.[\\\\/]+)?';
  let shown = text.replace(COLOURS, '').replace(BREAKS, '\n').replace(CONTROL, '');
  shown = shown.replace(new RegExp(before + CARD_FOLDER, 'giu'), '');
  shown = shown.replace(new RegExp(before + CREW, 'gimu'), '[crew command removed]');
  for (const name of names) shown = shown.replaceAll(name, name.replace(/-[^-]*$/, ''));
  return shown;
}

/** The bar shows who speaks: every line that does not come from MAW Cardcrew starts with it. names: the full names of all chats. root: the project folder. */
export function bar(text: string, names: string[], root: string): string {
  return tidy(text, names, root)
    .split('\n')
    .map((line) => '| ' + line)
    .join('\n');
}

/** For the change in a review: only the bar is added, after everything that some program takes for the end of a line. */
export function barOnly(text: string): string {
  return '| ' + text.replace(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/g, '$&| ');
}

const REMOVED = '[key removed]';

/** Keys that are known by their form. */
const TOKENS = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,
  /\bgh[oprsu]_[A-Za-z0-9_.-]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g,
  /\bA(?:KIA|SIA)[A-Z0-9]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\bxox[a-z]-[A-Za-z0-9-]{10,}/g,
  /\bsk-(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{20,}/g, // with a digit, because names of styles look like this too
];

/** An address with a password in it, unless the password is a placeholder. */
const ADDRESS = /(:\/\/[^\s/:@?#]*:)(?![${<*]|%[({s])[^\s/@?#]+@/g;

/** A long value behind a name such as password, secret or token. */
const NAMED =
  /((?:password|passwd|passphrase|pwd|secret|token|credential|authorization|(?:api|access|private)[_-]?key)[\w-]*["']?\s*(?:=>|:=|[:=])\s*["'`]?(?:(?:bearer|basic)\s+)?)([A-Za-z0-9+/_=.~-]{16,})/gi;

/** Letters and digits take turns in a random value. Words and names have their digits in one place. */
const random = (value: string): boolean =>
  (value.match(/\d+/g)?.length ?? 0) >= 2 && !/^\d+\.\d+\./.test(value) && (value.match(/\d(?=\D)|\D(?=\d)/g)?.length ?? 0) >= 4;

function removeKeys(text: string): string {
  let shown = text;
  for (const token of TOKENS) shown = shown.replace(token, REMOVED);
  shown = shown.replace(ADDRESS, `$1${REMOVED}@`);
  return shown.replace(NAMED, (all, name: string, value: string) => (random(value) ? name + REMOVED : all));
}

/** For everything that others can see: keys are removed, and the home folder, which holds a name, becomes ~. */
export function blankKeys(text: string, home: string): string {
  const shown = removeKeys(text);
  return home.replace(/[\\/]+$/, '') ? shown.replace(new RegExp(folderPattern(home), 'giu'), '~') : shown;
}

/** Does this line of a file hold something that must not get into the project? */
export function looksLikeKey(line: string): boolean {
  return removeKeys(line) !== line;
}
