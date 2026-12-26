// What runs inside of the page. The browser gets it as text.

const SHARED = String.raw`
  const seen = (e) => {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
  };
  const words = (e) => (e.innerText || e.value || e.getAttribute('aria-label') || e.title || '').trim().replace(/\s+/g, ' ');
  const nameOf = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/)[0] : '');
  const says = (e) => { const w = words(e); return nameOf(e) + (w ? ' "' + w.slice(0, 40) + '"' : ''); };
  const CLICKABLE = 'button, a[href], input, select, textarea, summary, label, [role=button], [role=tab], [onclick]';
  const covering = (e) => {
    const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return null;
    const top = document.elementFromPoint(x, y);
    return !top || e.contains(top) || top.contains(e) ? null : top;
  };`;

const wrapped = (body: string): string => `(() => {${SHARED}\n${body}\n})()`;

export interface Found {
  x: number;
  y: number;
  /** What it is, in words. */
  is: string;
  disabled: boolean;
  covered: string;
}
/** Where to click. A string: what can be clicked instead. */
export const find = (by: { text?: string; selector?: string }): string =>
  wrapped(String.raw`
  const by = ${JSON.stringify(by)};
  let found = [];
  if (by.selector) { try { found = [...document.querySelectorAll(by.selector)].filter(seen); } catch { return 'This selector is not valid.'; } }
  else {
    const wanted = by.text.toLowerCase().replace(/\s+/g, ' ');
    found = [...document.body.querySelectorAll('*')].filter((e) => seen(e) && words(e).toLowerCase().includes(wanted));
    const rank = (e) => (e.closest(CLICKABLE) || getComputedStyle(e).cursor === 'pointer' ? 0 : 1000) + (words(e).toLowerCase() === wanted ? 0 : 100) + Math.min(words(e).length, 99);
    found.sort((a, b) => rank(a) - rank(b));
  }
  const e = found[0];
  if (!e) {
    const all = [...document.querySelectorAll(CLICKABLE)].filter(seen).slice(0, 25).map(says);
    return 'Nothing visible fits. ' + (all.length ? 'These can be clicked: ' + all.join(', ') : 'The page has no button or link.');
  }
  e.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  const r = e.getBoundingClientRect(), over = covering(e);
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), is: says(e), disabled: !!e.closest(':disabled'), covered: over ? says(over) : '' };`);

export interface Report {
  title: string;
  text: string;
  faults: string[];
}
/** What a person would notice, and what a chat without eyes would not. */
export const report = wrapped(String.raw`
  const faults = [], say = (e, what) => { if (faults.length < 12) faults.push(says(e) + ' ' + what); };
  const root = document.documentElement, all = [...document.body.querySelectorAll('*')].filter(seen);
  if (root.scrollWidth > innerWidth + 1) faults.push('The page is wider than the window: ' + root.scrollWidth + ' of ' + innerWidth + ' pixels.');
  const own = (e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
  for (const e of all) {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (own(e) || e.matches(CLICKABLE)) {
      if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth && s.overflowX !== 'visible' && s.overflowX !== 'auto' && s.overflowX !== 'scroll') say(e, 'is cut off: its text needs ' + e.scrollWidth + ' pixels and has ' + e.clientWidth);
      else if ((r.left < -1 && r.right > 1) || (r.right > innerWidth + 1 && r.left < innerWidth - 1)) say(e, 'stands half outside of the window');
      else if ((r.top < -1 && r.bottom > 1 && !scrollY) || (r.bottom > innerHeight + 1 && r.top < innerHeight - 1 && root.scrollHeight <= innerHeight + 1 && !inScroller(e))) say(e, 'stands half outside of the window');
    }
    if (e.matches(CLICKABLE)) { const over = covering(e); if (over && !inScroller(e)) say(e, 'is covered by ' + says(over)); }
  }
  function inScroller(e) {
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight + 1) return true;
    return false;
  }
  return { title: document.title, text: document.body.innerText.replace(/[^\S\n]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim(), faults };`);

/** Pictures a second, if the page draws by itself. Otherwise null. */
export const speed = String.raw`(async () => {
  if (!document.querySelector('canvas')) return null;
  let n = 0; const from = performance.now();
  while (performance.now() - from < 1000) { await new Promise((next) => { requestAnimationFrame(next); setTimeout(next, 1000); }); n++; }
  return Math.round((n * 1000) / (performance.now() - from));
})()`;
