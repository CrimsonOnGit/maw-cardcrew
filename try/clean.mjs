// THROWAWAY SPIKE. Text from other chats and from tests: shown, never deleted, and always recognisable.
const quote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Paths inside a card folder become paths inside the project. A crew command is replaced, the rest of its line stays. Full chat names become short ones.
 *  root is the project folder. It is matched word for word, because it may contain spaces. */
export function tidy(text, names = [], root = '') {
  let t = String(text).replace(/\r\n?/g, '\n').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f\u2028\u2029]/g, '');
  const inner = String.raw`\.cardcrew[\\/]+(?:work[\\/]+[A-Za-z0-9_-]+|line)[\\/]+`;
  if (root) { const r = root.replace(/\\/g, '/').replace(/\/$/, ''); for (const v of new Set([r, encodeURI(r)])) t = t.replace(new RegExp(`${quote(v).replace(/\//g, String.raw`[\\/]+`)}[\\\\/]+${inner}`, 'gi'), ''); }
  t = t.replace(new RegExp(String.raw`(?:\.[\\/]+)?${inner}`, 'g'), '');
  t = t.replace(/(?:\.[\\/]+)?\.cardcrew[\\/]+crew(?:\.cmd)?\b(?:[ \t]+(?:next|check|submit|need|giveback|approve|changes|plan|join|help)\b(?:[ \t]+[a-z]+-[0-9a-f]{4}\b)?)?/g, '[crew command removed]');
  for (const n of names) t = t.replaceAll(n, n.split('-')[0]); return t;
}
/** The bar shows who speaks: every line that did not come from MAW Cardcrew starts with it. */
export const bar = (text, names = [], root = '') => tidy(text, names, root).split('\n').map((l) => '| ' + l).join('\n');
export const indent = (t) => t.split('\n').map((l) => '  ' + l).join('\n');
export const badPath = (p) => /[\u0000-\u001f\u007f\u2028\u2029]/.test(p);
