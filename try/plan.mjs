// THROWAWAY SPIKE. Plan checks, version 6: every card says what it is good for, a card that repairs a bug describes the bug and its cause, and the first plan of a goal is a prototype. As before: cards can be dropped, paths get the spelling of the project, every feature says how to try it,
// and (rules 42 to 48) big cards, tiny cards that can only follow each other, folder locks, files that many cards want, long files and large plans have to be explained.
/** One spelling for comparing, the same as in the card rules: forward slashes, no ./ or .. inside, one Unicode form, lower case. '' is the whole project. A path that leaves the project keeps its .. and is refused later. */
export const fold = (p) => { const out = []; for (const x of String(p).replace(/\\/g, '/').normalize('NFC').toLowerCase().split('/')) { if (x === '' || x === '.') continue; if (x === '..' && out.length && out.at(-1) !== '..') out.pop(); else out.push(x); } return out.join('/'); };
export const clash = (a, b) => { const x = fold(a), y = fold(b); return x === y || !x || !y || x.startsWith(y + '/') || y.startsWith(x + '/'); };
/** Is this file covered by the card's list? Upper and lower case count as the same, as on Windows. */
export const covers = (list, file) => list.some((w) => { const a = fold(w), b = fold(file); return a === '' || a === b || b.startsWith(a + '/'); });
/** The parts of a path, without . and .., in the case in which they were written. */
const partsOf = (p) => { const out = []; for (const x of String(p).replace(/\\/g, '/').normalize('NFC').split('/')) { if (x === '' || x === '.') continue; if (x === '..' && out.length && out.at(-1) !== '..') out.pop(); else out.push(x); } return out; };
/** Gives every path the spelling the project already uses, so that one file never gets two names. files: tracked files first, then paths of other cards. */
export function speller(files) {
  const names = new Map(); const learn = (parts) => { for (let n = 1; n <= parts.length; n++) { const f = fold(parts.slice(0, n).join('/')); if (!names.has(f)) names.set(f, parts[n - 1]); } };
  files.forEach((f) => learn(partsOf(f)));
  return (p) => { if (/[\u0000-\u001f\u007f]/.test(p) || /^[\\/]|^[a-z]:/i.test(p)) return p; /* refused later, so it stays as it is */ const parts = partsOf(p); const out = parts.map((x, n) => names.get(fold(parts.slice(0, n + 1).join('/'))) ?? x); learn(out); return (out.join('/') || '.') + (/[\\/]$/.test(p) && out.length ? '/' : ''); };
}
export const SIZE = { warnFiles: 5, askFiles: 8, maxFiles: 20, longFile: 500, contested: 3, shown: 5, warnCards: 40, maxCards: 60, firstCards: 15, wholeCards: 10, smallCards: 5 };
/** What a card that repairs a bug has to say, besides the words of the owner, which the program adds itself. */
export const BUG = { steps: 'how to see the bug', expected: 'what should happen', actual: 'what happens instead', cause: 'why it happens, with file and function', cause_is: '"confirmed" or "suspected"' };
/** Names that Windows cannot store: device names, some characters, and a dot or a space at the end. They are refused everywhere, because the crew may sit on two PCs. */
export const unstorable = (p) => String(p).replace(/\\/g, '/').split('/').some((x) => x !== '' && x !== '.' && x !== '..' && (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(x) || /[<>:"|?*]/.test(x) || /[ .]$/.test(x)));
/** A path and all the folders above it. */
export const ways = (f) => { const x = trail(f).split('/'); return x.map((_, i) => x.slice(0, i + 1).join('/')); }; const trail = (f) => String(f).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
const BUG_LIKE = '"bug": {"steps": "node cli.js 5 km m", "expected": "5000 m", "actual": "5 m", "cause": "lib/length.js, convert(): the factor is never used", "cause_is": "confirmed"}';
const LOCK = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|deno\.lock|poetry\.lock|uv\.lock|Pipfile\.lock|Cargo\.lock|go\.sum|composer\.lock|Gemfile\.lock|packages(-lock)?\.(lock\.)?json|pubspec\.lock|mix\.lock)$/i;
const DATA = /\.(json|jsonl|csv|tsv|xml|svg|ya?ml|toml|po|geojson)$/i, MADE = /\.min\.[a-z]+$|\.(map|snap)$/i, MADE_DIR = /(^|\/)(dist|build|out|vendor|generated)\//i;
/** Files whose length says nothing: lock files, data and generated files. head: the first lines of the file. */
export const exempt = (file, head = '') => LOCK.test(file) || DATA.test(file) || MADE.test(file) || MADE_DIR.test(file) || (/generated/i.test(head) && /do not edit|@generated/i.test(head));
const seen = new WeakMap(); /** The files of the project, folded once, by folder. */
const index = (files) => { let d = seen.get(files); if (!d) { d = { all: new Map(files.map((f) => [fold(f), f])), dirs: new Map() }; for (const [f, x] of d.all) { const p = f.split('/'); for (let n = 1; n < p.length; n++) { const k = p.slice(0, n).join('/'); if (!d.dirs.has(k)) d.dirs.set(k, []); d.dirs.get(k).push([f, x]); } } seen.set(files, d); } return d; };
/** A listed path is a folder if it is written as one, or if there are files below it: in the project, or on other open cards. */
const isFolder = (path, files) => { const f = fold(path); return f === '' || /[\\/]$/.test(path) || index(files).dirs.has(f); };
/** Every file a card holds: what it lists, plus the known files inside listed folders. A new folder without known files counts as one. */
export function cardFiles(card, files) { const out = new Map(); for (const p of card.change ?? []) { const f = fold(p), inside = f === '' ? index(files).all : index(files).dirs.get(f); if (isFolder(p, files) && inside) for (const [k, x] of inside) out.set(k, x); else out.set(f, p); } return [...out.values()]; }
/** The files of the project, and those that open cards are going to create. */
const known = (cards, files) => { const have = index(files).all; const more = new Map(); for (const c of cards) for (const p of c.change ?? []) { const f = fold(p); if (f && !/[\\/]$/.test(p) && !have.has(f) && !index(files).dirs.has(f)) more.set(f, p); } return more.size ? [...files, ...more.values()] : files; };
const answers = (shared, file) => (shared ?? []).find((s) => [s?.file ?? []].flat().some((f) => fold(f) === fold(file)));
/** The files that most unfinished cards want, most wanted first: who changes them, who only relies on them, how long they are and what the plan says about it. */
export function wanted(cards, files = [], lines = {}, shared = []) {
  const m = new Map(), all = known(cards, files); const at = (f) => m.get(fold(f)) ?? m.set(fold(f), { file: f, change: [], rely: [] }).get(fold(f));
  for (const c of cards) { for (const f of cardFiles(c, all)) at(f).change.push(c.id); for (const f of c.rely_on ?? []) if (!isFolder(f, all)) at(f).rely.push(c.id); }
  return [...m.values()].filter((w) => w.change.length).map((w) => ({ ...w, lines: lines[w.file], answer: answers(shared, w.file) })).sort((a, b) => b.change.length - a.change.length || b.rely.length - a.rely.length || (a.file < b.file ? -1 : 1));
}
const reaches = (by, from, to, been = new Set()) => { for (const a of by.get(from)?.after ?? []) { if (a === to) return true; if (!been.has(a)) { been.add(a); if (reaches(by, a, to, been)) return true; } } return false; };
export const example = {
  features: [{ id: 'cli', title: 'Command line', finish: 'C03', try: { say: 'Convert 5 km to m. It shows 5000 m.', run: 'node cli.js 5 km m', steps: ['Run node cli.js 5 km m. It shows 5000 m.', 'Run node cli.js 2 kg g. It shows 2000 g.', 'Run node cli.js 5 km xx. It says that it does not know xx.'] } }],
  for_owner: [],
  cards: [
    { id: 'C01', title: 'Length converter', feature: 'cli', goal: 'Convert lengths between km, m and cm.', context: 'Lengths are what people convert most.', change: ['lib/length.js', 'test/length.test.js'], rely_on: [], after: [], done_when: ["convert(5, 'km', 'm') returns 5000", 'an unknown unit throws an Error that names the unit'], check: 'node --test test/length.test.js' },
    { id: 'C02', title: 'Weight converter', feature: 'cli', goal: 'Convert weights between t, kg and g.', context: 'Cooks and travellers need weights.', change: ['lib/weight.js', 'test/weight.test.js'], rely_on: [], after: [], done_when: ["convert(2, 'kg', 'g') returns 2000", 'an unknown unit throws an Error that names the unit'], check: 'node --test test/weight.test.js' },
    { id: 'C03', title: 'Wire the command line', feature: 'cli', goal: 'Make both converters usable from the command line.', context: 'Without it nobody can use the converters.', change: ['cli.js', 'test/cli.test.js'], rely_on: ['lib/length.js', 'lib/weight.js'], after: ['C01', 'C02'], done_when: ['node cli.js 5 km m prints exactly: 5000 m', 'node cli.js 5 km xx exits with code 1 and names xx'], check: 'node --test test/cli.test.js', proof: { run: 'node cli.js 5 km m', expect: '5000 m' } },
  ],
};
const OPEN = new Set(['working', 'review', 'merging']);
/** An entry that is null counts as missing. */
const bare = (v, deep = 0) => (deep > 5 || !v || typeof v !== 'object' ? v : Array.isArray(v) ? v.map((x) => bare(x, deep + 1)) : Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([k, x]) => [k, bare(x, deep + 1)])));
/** Wrong types and missing ids come first, all of them, each with its name: a list written as one entry, a number where a text belongs. Nothing else is judged before they are right. */
function types(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return ['The file is not a JSON object.'];
  const e = [], text = (v) => v === undefined || typeof v === 'string', thing = (v) => !!v && typeof v === 'object' && !Array.isArray(v), texts = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string'), things = (v) => Array.isArray(v) && v.every(thing);
  for (const k of ['cards', 'features', 'shared']) if (p[k] !== undefined && !things(p[k])) e.push(`"${k}" must be a list of entries: "${k}": [ {...} ].`);
  for (const k of ['drop', 'later', 'for_owner']) if (p[k] !== undefined && !texts(p[k])) e.push(`"${k}" must be a list of texts: "${k}": ["..."].`);
  for (const k of ['setup', 'check', 'start']) if (!text(p[k])) e.push(`"${k}" must be one command, written as a text.`);
  for (const c of things(p.cards) ? p.cards : []) { const n = typeof c.id === 'string' && c.id ? c.id : 'A card'; if (c.id === undefined || c.id === '') e.push('A card has no id.'); for (const k of ['id', 'title', 'goal', 'context', 'check', 'feature', 'why', 'replaces']) if (!text(c[k])) e.push(`${n}: "${k}" must be a text.`); for (const k of ['change', 'rely_on', 'after', 'done_when']) if (c[k] !== undefined && !texts(c[k])) e.push(`${n}: "${k}" must be a list of texts.`);
    if (c.proof !== undefined && !(thing(c.proof) && text(c.proof.run) && text(c.proof.expect))) e.push(`${n}: "proof" looks like this, with two texts: {"run": "node cli.js 5 km m", "expect": "5000 m"}.`);
    if (c.bug !== undefined && !(thing(c.bug) && [...Object.keys(BUG), 'output'].every((k) => text(c.bug[k])))) e.push(`${n}: "bug" looks like this, with texts: ${BUG_LIKE.slice(7)}.`); }
  for (const f of things(p.features) ? p.features : []) { const n = typeof f.id === 'string' && f.id ? `Feature "${f.id}"` : 'A feature'; if (f.id === undefined || f.id === '') e.push('A feature has no id.'); for (const k of ['id', 'title', 'finish']) if (!text(f[k])) e.push(`${n}: "${k}" must be a text.`); if (f.try !== undefined && !(thing(f.try) && text(f.try.say) && text(f.try.run))) e.push(`${n}: "try" looks like this, with texts: {"say": "Convert 5 km to m. It shows 5000 m.", "run": "node cli.js 5 km m"}.`); if (thing(f.try) && f.try.steps !== undefined && !(Array.isArray(f.try.steps) && f.try.steps.length <= 6 && f.try.steps.every((x) => typeof x === 'string' && x.trim()))) e.push(`${n}: "steps" under "try" must be a list of at most 6 texts.`); }
  for (const x of things(p.shared) ? p.shared : []) if (!(typeof x.file === 'string' || texts(x.file)) || !text(x.split) || !text(x.why)) e.push('An entry under "shared" looks like this: {"file": "src/app.js", "split": "C01"} or {"file": "src/app.js", "why": "..."}.');
  return [...new Set(e)];
}

/**
 * Puts a new plan on top of the one in force.
 * old: the plan in force. add: what the planner sent. state(id): the state of an old card.
 * must: a stopped card that has to be taken over or dropped, a feature that has to be changed, repair: true when main is broken, first: true for the first plan of a goal, newCheck: true if the project has no check yet, base: the card that creates the check, as long as it has not landed, or later: what still comes after the stage that is being planned. files: the tracked files of the project.
 * again_: the owner said yes. Then the rules about size, folders and wanted files are not judged a second time, because the crew went on working meanwhile.
 * A repair plan needs no feature and no proof. It may also be only a note for the owner, if the cause lies outside the project.
 * Returns the whole plan, the new cards, `more` (old cards that now wait for something they did not wait for before), `drop`, the features it changes, and every problem at once.
 */
export function join(old, add, state, must = {}, files = [], lines = {}, again_ = false) {
  add = bare(add); const wrong = types(add); if (wrong.length) return { note: false, whole: null, news: [], more: [], drop: [], changes: [], owner: [], later: null, wanted: [], warnings: [], problems: wrong };
  const e = []; const spell = speller([...files, ...old.cards.flatMap((c) => [...(c.change ?? []), ...(c.rely_on ?? [])])]);
  const news = (Array.isArray(add?.cards) ? add.cards : []).map((c) => ({ ...c, change: Array.isArray(c.change) ? [...new Set(c.change.map(spell))] : c.change, rely_on: Array.isArray(c.rely_on) ? [...new Set(c.rely_on.map(spell))] : [] }));
  if (must.base && !must.repair) for (const c of news) if (c.replaces !== must.base && Array.isArray(c.after ?? [])) c.after = [...new Set([...(c.after ?? []), must.base])]; // nothing else can pass before the project's check exists
  const drop = [...new Set(add?.drop ?? [])]; const before = new Map(old.cards.map((c) => [c.id, c])); const taken = new Set(news.map((c) => c.replaces).filter(Boolean)); const gone = new Set([...taken, ...drop]);
  const note = must.repair && !news.length && !drop.length && (add?.for_owner ?? []).length > 0; if (!news.length && !drop.length && !note) e.push(must.repair ? 'There are no cards. If the cause lies outside the project, write under "for_owner" what your user has to do.' : 'There are no cards.');
  for (const c of news) if (before.has(c.id)) e.push(`${c.id}: this number is taken. Use a new one.`);
  for (const g of gone) {
    const s = before.has(g) ? state(g) : null; const word = drop.includes(g) ? 'drop' : 'replaces';
    if (!s) e.push(`"${word}" names ${g}, which does not exist.`);
    else if (OPEN.has(s)) e.push(`${g}: a chat is working on it. Leave it as it is.`);
    else if (s === 'done') e.push(`${g}: it is finished. Leave it as it is.`);
    if (drop.includes(g) && taken.has(g)) e.push(`${g}: a card cannot be dropped and taken over.`);
  }
  if (must.base && drop.includes(must.base)) e.push(`${must.base}: this card creates the project's check, so it cannot be dropped. Let a new card take it over with "replaces".`);
  if (must.card && !gone.has(must.card)) e.push(`No card says "replaces": "${must.card}". If nobody needs that card any more, write "drop": ["${must.card}"].`);

  const heirs = (id) => news.filter((c) => c.replaces === id).map((c) => c.id); const point = (ids = []) => [...new Set(ids.flatMap((d) => (gone.has(d) ? heirs(d) : [d])))];
  const again = new Map((add?.features ?? []).filter((f) => old.features.some((o) => o.id === f.id)).map((f) => [f.id, f])); // old features that this plan changes
  for (const f of again.values()) if (!news.some((c) => c.id === f.finish)) e.push(`Feature "${f.id}" already exists. To change it, give it a finish card from this plan. For something new, use a new id.`);
  if (must.feature && !again.has(must.feature)) e.push(`Name the feature "${must.feature}" again under "features", with a new finish card and a new proof.`);

  // Somebody who has not seen the bug has to repair it, so the plan says what it looks like and why it happens.
  if ((must.feature || (must.repair && news.length)) && !news.some((c) => c.bug)) e.push(`At least one card has to describe the bug that it repairs: ${BUG_LIKE}. If you are not sure about the cause, write "cause_is": "suspected".`);
  for (const c of news) if (c.bug) { const miss = Object.keys(BUG).filter((k) => !String(c.bug[k] ?? '').trim()); if (miss.length) e.push(`${c.id}: "bug" does not say ${miss.map((k) => `${BUG[k]} ("${k}")`).join(', ')}.`); else if (!['confirmed', 'suspected'].includes(c.bug.cause_is.trim().toLowerCase())) e.push(`${c.id}: "cause_is" must be "confirmed" (you saw it happen and found the place) or "suspected".`); }
  const features = []; const ended = new Set();
  for (const f of old.features) {
    if (again.has(f.id)) features.push({ ...f, ...again.get(f.id) });
    else if (taken.has(f.finish)) features.push({ ...f, finish: heirs(f.finish).at(-1) });
    else if (drop.includes(f.finish)) { // without its finish card a feature ends, but only if nothing of it is left to do
      const rest = old.cards.filter((c) => c.feature === f.id && !gone.has(c.id) && state(c.id) !== 'done');
      if (rest.length || news.some((c) => c.feature === f.id)) e.push(`${f.finish} finishes feature "${f.id}". Give the feature a new finish card, or drop its other cards too.`); ended.add(f.id);
    } else features.push(f);
  }
  features.push(...(add?.features ?? []).filter((f) => !again.has(f.id)));

  const cards = [...old.cards.filter((c) => !gone.has(c.id)), ...news].map((c) => ({ ...c, after: point(c.after) })); const fresh = new Set(news.map((c) => c.id)); const by = new Map(cards.map((c) => [c.id, c]));
  // The finish card waits for all other cards of its feature. The program adds that itself, unless the finish card has already been started.
  for (const f of features) {
    const c = by.get(f.finish); if (!c) continue; const started = !fresh.has(c.id) && !['ready', 'stopped'].includes(state(c.id));
    const late = cards.filter((o) => o.feature === f.id && o.id !== c.id && fresh.has(o.id) && !(c.after ?? []).includes(o.id));
    if (started && late.length) e.push(`Feature "${f.id}": its finish card ${c.id} is ${state(c.id) === 'done' ? 'done' : 'already being worked on'}. To change the feature, name it again under "features" with a new finish card and a new proof.`);
    else if (!started) c.after = [...new Set([...(c.after ?? []), ...cards.filter((o) => o.feature === f.id && o.id !== c.id).map((o) => o.id)])];
  }
  // An early card splits a file that older cards also change. Those that nobody has started wait for it; those in work are finished first, because they hold the file.
  for (const s of add?.shared ?? []) if (s?.split && by.has(s.split)) for (const w of wanted(cards.filter((c) => state(c.id) !== 'done' || fresh.has(c.id)), files, lines, [s])) { if (!w.answer || !w.change.includes(s.split)) continue; for (const id of w.change) { const c = by.get(id); if (id === s.split || fresh.has(id) || !['ready', 'stopped'].includes(state(id)) || reaches(by, s.split, id) || reaches(by, id, s.split)) continue; c.after = [...(c.after ?? []), s.split]; } }
  // A project without a check gets one from its first card. Until that card has landed, nothing else could pass, so everybody waits for it. The same holds for the cards that take over from it.
  const makers = must.base && taken.has(must.base) ? news.filter((c) => c.replaces === must.base) : must.newCheck && String(add?.check ?? '').trim() ? news : []; const starts = makers.filter((c) => !(by.get(c.id).after ?? []).some((d) => makers.some((m) => m.id === d) || (fresh.has(d) || state(d) !== 'done') && !gone.has(d))).map((c) => c.id);
  if (starts.length > 1) e.push(`This project has no check yet, so one small card has to come first and create what ${add?.check ? `"${add.check}"` : 'the check'} needs. ${starts.slice(0, -1).join(', ')} and ${starts.at(-1)} start at the same time. Let all other cards wait for that first card with "after".`);
  if (must.newCheck && starts.length === 1 && !must.repair) for (const c of cards) if (!fresh.has(c.id) && ['ready', 'stopped'].includes(state(c.id)) && !reaches(by, starts[0], c.id) && !reaches(by, c.id, starts[0])) c.after = [...(c.after ?? []), starts[0]]; // a check that comes with a second plan: cards that nobody has started wait for it too
  const more = cards.filter((c) => !fresh.has(c.id)).map((c) => { const had = new Set(point(before.get(c.id).after)); return { id: c.id, deps: c.after.filter((d) => !had.has(d) && state(d) !== 'done') }; }).filter((m) => m.deps.length); // old cards that now wait for something they did not wait for before
  const over = again_ ? { problems: [], warnings: [], wanted: [] } : shape(cards.filter((c) => state(c.id) !== 'done' || fresh.has(c.id)), fresh, add?.shared ?? [], files, lines, (id) => (fresh.has(id) ? 'new' : before.has(id) ? state(id) : null), (id) => before.get(id), new Set(makers.length ? starts : [])); e.push(...over.problems);
  const rest = must.later ?? [], left = add?.later; if (!again_ && left && left.length < rest.length) over.warnings.push(`Under "later" there were ${rest.length} lines for after this stage. Your plan leaves ${left.length || 'none'}. Gone: ${rest.filter((x) => !left.includes(x)).map((x) => `"${x}"`).join(', ')}. That is right only if this plan builds them. Otherwise write them again.`); // the list is what is left of the goal, so it must not shrink by accident
  // Every goal that is more than small starts with a prototype, unless the owner does not want one. And a small wish leaves nothing behind that nobody asked for.
  const leaves = (add?.later ?? []).length; if (!again_ && must.first && (news.length > SIZE.firstCards || (news.length > SIZE.wholeCards && !leaves))) over.warnings.push(`This is the first plan for this goal, and it has ${news.length} cards${leaves ? '' : ' and leaves nothing for later'}. Plan a prototype first: the smallest version that works from start to finish, about 5 to ${SIZE.firstCards} cards. Your user tries it before the rest is planned. Put the rest under "later", one line per stage.`);
  if (!again_ && must.first !== undefined && leaves && news.length < SIZE.smallCards) over.warnings.push(`This plan has only ${news.length} ${news.length === 1 ? 'card' : 'cards'} and still leaves something for later: ${(add?.later ?? []).map((x) => `"${x}"`).join(', ')}. Did your user ask for it? If not, write "later": [].`);
  const whole = { features, cards }; const changed = new Set((add?.features ?? []).map((f) => f.id));
  e.push(...lint(whole, fresh, new Set(old.cards.filter((c) => state(c.id) === 'done').map((c) => c.id)), changed, ended, !!must.repair, new Set(files.flatMap(ways))));
  return { note, whole, news: news.map((c) => by.get(c.id)), more, drop, changes: [...again.keys()], owner: add?.for_owner ?? [], later: add?.later ?? null, wanted: over.wanted, warnings: over.warnings, problems: [...new Set(e)] };
}
/** Rules 42 to 48. cards: all unfinished ones, old and new. Only new cards can be the reason for a problem or a warning, because the planner cannot change the others. state(id): 'new', or the state of an old card. */
export function shape(cards, fresh, shared = [], files = [], lines = {}, state = (id) => (fresh.has(id) ? 'new' : 'ready'), card = () => null, alone = new Set()) {
  const problems = [], warnings = []; const by = new Map(cards.map((c) => [c.id, c])), news = cards.filter((c) => fresh.has(c.id)), tracked = index(files).all, all = known(cards, files); const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`); const isNew = (w) => w.change.some((x) => fresh.has(x));
  for (const c of news) {
    const mine = cardFiles(c, files), old = mine.filter((f) => tracked.has(fold(f))), why = String(c.why ?? '').trim(); const long = old.reduce((n, f) => n + (lines[f] ?? 0), 0), size = `${mine.length} files${long ? ` with ${long} lines` : ''}`;
    const others = known(cards.filter((o) => o !== c), files); const folders = (c.change ?? []).filter((p) => { const f = fold(p); return f === '' || index(others).dirs.has(f); }); // a folder that other open cards write into counts as existing
    if (old.length > SIZE.maxFiles) problems.push(`${c.id}: "change" covers ${old.length} existing files. The limit is ${SIZE.maxFiles}. Build the heart of the system on one card and the rest on cards that wait for it.`);
    else if (mine.length > SIZE.askFiles && !why) problems.push(`${c.id} changes ${size}. If they only make sense together, keep them on one card and write under "why" what holds them together. If not, make it several cards.`);
    else if (mine.length > SIZE.askFiles) warnings.push(`${c.id} changes ${size}. Your reason: ${why}. Keep it if that is one system. Make it several cards only if each part can be built and tested alone.`);
    else if (mine.length > SIZE.warnFiles) warnings.push(`${c.id} changes ${size}. Keep it if they only make sense together. Otherwise make it several cards.`);
    for (const p of folders) if (!why) problems.push(`${c.id} lists the folder ${p}, which already exists or which other cards write into, so nobody else could change anything in it. List the files, or write under "why" what the card needs the whole folder for.`);
  }
  const top = wanted(cards, files, lines, shared);
  for (const w of top) if (!tracked.has(fold(w.file)) && w.change.length > 1) for (const a of w.change) for (const b of w.change) if (a < b && (fresh.has(a) || fresh.has(b)) && !reaches(by, a, b) && !reaches(by, b, a)) problems.push(`${a} and ${b} both list the new file ${w.file}. Say with "after" which one comes first.`);
  for (const w of top) { const s = w.answer; if (!s?.split || !isNew(w)) continue; // a card that splits the file must come first, and the others must really use the new files
    if (state(s.split) === 'done' ? !covers(card(s.split)?.change ?? [], w.file) : !w.change.includes(s.split)) { problems.push(`${w.file}: "split" names ${s.split}, which is no card that changes this file.`); continue; }
    const rest = w.change.filter((x) => x !== s.split && !['working', 'review', 'merging'].includes(state(x))); // cards in work are finished before the split, because they hold the file
    const early = rest.filter((x) => fresh.has(x) && state(s.split) !== 'done' && !reaches(by, x, s.split)); if (early.length) problems.push(`${list(early)} ${early.length > 1 ? 'change' : 'changes'} ${w.file} but ${early.length > 1 ? 'do' : 'does'} not wait for ${s.split}, which splits it. Add ${s.split} to "after".`);
    if (rest.length >= SIZE.contested) { const o = rest.filter((x) => !fresh.has(x)); problems.push(`${w.file}: ${s.split} splits it, but ${list(rest)} still change it. Let them change the new files instead.${o.length ? ` ${list(o)} ${o.length > 1 ? 'are' : 'is'} from an earlier plan: write a new card with "replaces" for ${o.length > 1 ? 'each of them' : 'it'}.` : ''}`); } }
  // every wanted file needs an answer; files that the same cards want are named together
  const open = new Map(); for (const w of top) if (w.change.length >= SIZE.contested && isNew(w) && !w.answer?.split && !String(w.answer?.why ?? '').trim()) { const k = w.change.join(); open.set(k, [...(open.get(k) ?? []), w]); }
  for (const g of open.values()) { const f = g.length > 1 ? `[${g.map((w) => `"${w.file}"`).join(', ')}]` : `"${g[0].file}"`; problems.push(`${list(g[0].change)} all change ${list(g.map((w) => w.file))}, so they would run one after another. If these changes are one system, put them on one card. If they only meet in ${g.length > 1 ? 'these files' : 'this file'}, let an early card split ${g.length > 1 ? 'them' : 'it'} and add to the list "shared": {"file": ${f}, "split": "<that card>"}. If neither makes sense, add {"file": ${f}, "why": "..."}.`); }
  const long = top.filter((w) => w.lines > SIZE.longFile && !w.answer && isNew(w)); if (long.length) warnings.push(`Long files that your cards change: ${long.slice(0, SIZE.shown).map((w) => `${w.file} (${w.lines} lines, ${w.change.length} ${w.change.length > 1 ? 'cards' : 'card'})`).join(', ')}${long.length > SIZE.shown ? ` and ${long.length - SIZE.shown} more` : ''}. If a part you need is a topic of its own, let an early card move it into a file of its own.`);
  // Small cards that can only follow each other gain nothing from being several cards, but each costs a review, a test run and a merge.
  const heads = new Map(), tails = new Set(), open_ = (c) => (c.after ?? []).filter((x) => by.has(x)); for (const b of news) for (const a of open_(b)) { const x = by.get(a); if (!fresh.has(a) || alone.has(a) || x.feature !== b.feature || !open_(b).every((d) => d === a || reaches(by, a, d))) continue; if (cards.every((o) => o === b || !open_(o).includes(a) || reaches(by, o.id, b.id))) { heads.set(a, b.id); tails.add(b.id); } }
  for (const c of news) { if (tails.has(c.id)) continue; let group = [c], union = new Set(cardFiles(c, all).map(fold)); const say = () => { if (group.length > 1) warnings.push(`${list(group.map((x) => x.id))} can only be done one after the other, and together they change ${union.size} files. Every card also costs a review, a test run and a merge. Make them one card, unless each is a good piece of work of its own.`); }; for (let k = heads.get(c.id); k; k = heads.get(k)) { const n = by.get(k), more = new Set([...union, ...cardFiles(n, all).map(fold)]); if (more.size <= SIZE.warnFiles) { group.push(n); union = more; } else { say(); group = [n]; union = new Set(cardFiles(n, all).map(fold)); } } say(); }
  if (news.length > SIZE.maxCards) problems.push(`This plan has ${news.length} cards. Plan at most ${SIZE.maxCards}, better ${SIZE.warnCards}: first the smallest version that works from start to finish. Put the rest under "later", one line per stage.`);
  else if (news.length > SIZE.warnCards) warnings.push(`This plan has ${news.length} cards. 20 to ${SIZE.warnCards} at a time work better, because later cards should fit what was really built.`);
  return { problems, warnings, wanted: top.slice(0, SIZE.shown) };
}
/** fresh: the ids that are new. Only problems that involve a new card are named, because the planner cannot change the others. */
export function lint(p, fresh = new Set((p?.cards ?? []).map((c) => c.id)), done = new Set(), changed = new Set((p?.features ?? []).map((f) => f.id)), ended = new Set(), repair = false, has = new Set()) {
  const e = []; if (!p || typeof p !== 'object') return ['The file is not a JSON object.']; const cards = Array.isArray(p.cards) ? p.cards : [];
  const ids = new Set(); for (const c of cards) { const n = c.id || '(card without id)'; if (!c.id) e.push('A card has no id.'); if (ids.has(c.id)) e.push(`${n}: this id is used twice.`); ids.add(c.id); if (!fresh.has(c.id)) continue;
    if (/[\\/@]/.test(c.title ?? '')) e.push(`${n}: the title may not contain / \\ or @, because it is shown on the shared board.`);
    for (const k of repair ? ['title', 'goal', 'context', 'check'] : ['title', 'goal', 'context', 'check', 'feature']) if (typeof c[k] !== 'string' || !c[k].trim()) e.push(`${n}: "${k}" is missing.${k === 'context' ? ' One sentence: what is this card good for in the product?' : ''}`);
    if (!Array.isArray(c.change) || !c.change.length) e.push(`${n}: "change" lists no files.`); if (!Array.isArray(c.done_when) || !c.done_when.length) e.push(`${n}: "done_when" is empty.`); else if (c.done_when.length > 5) e.push(`${n}: "done_when" has ${c.done_when.length} lines. The limit is 5, so split the card.`);
    for (const f of [...(c.change ?? []), ...(c.rely_on ?? [])]) if (/[\u0000-\u001f\u007f]/.test(f)) e.push(`${n}: a path contains a line break or another control character.`); else if (/[*?]/.test(f)) e.push(`${n}: "${f}" has a wildcard. Name files or whole folders.`); else if (/^[\\/]|^[a-z]:/i.test(f) || fold(f).split('/')[0] === '..') e.push(`${n}: "${f}" leaves the project.`); else if (unstorable(f) && !has.has(trail(f))) e.push(`${n}: Windows cannot store the name "${f}". Use another one.`);
    for (const f of c.change ?? []) if ((c.rely_on ?? []).some((g) => clash(f, g))) e.push(`${n}: "${f}" is in both "change" and "rely_on".`); }
  for (const c of cards) for (const a of c.after ?? []) if (!ids.has(a)) e.push(`${c.id}: "after" names ${a}, which does not exist.`);
  const by = new Map(cards.map((c) => [c.id, c])); const st = new Map(); const walk = (id, path) => { if (st.get(id) === 2) return; if (st.get(id) === 1) { e.push(`Cards wait for each other in a circle: ${[...path.slice(path.indexOf(id)), id].join(' > ')}. A finish card always waits for the other cards of its feature.`); return; } st.set(id, 1); for (const a of by.get(id)?.after ?? []) if (by.has(a)) walk(a, [...path, id]); st.set(id, 2); }; for (const id of ids) walk(id, []);
  const feats = Array.isArray(p.features) ? p.features : []; if (!feats.length && !ended.size && !repair) e.push('There are no features.'); const fids = new Set(); for (const f of feats) { if (fids.has(f.id)) e.push(`Feature "${f.id}": this id is used twice.`); fids.add(f.id); } for (const c of cards) if (fresh.has(c.id) && c.feature && !fids.has(c.feature)) e.push(`${c.id}: feature "${c.feature}" is not in the list of features.`);
  for (const f of feats) if (changed.has(f.id)) { if (!f.title) e.push(`Feature "${f.id}": "title" is missing.`); if (/[\\/@]/.test(f.title ?? '')) e.push(`Feature "${f.id}": the title may not contain / \\ or @, because it is shown on the shared board.`); if (!f.try?.say) e.push(`Feature "${f.id}" needs "try" with "say": one sentence that tells your user how to see that it works.`); }
  for (const f of feats) { const c = by.get(f.finish); if (!c) e.push(`Feature "${f.id}": its finish card ${f.finish ?? ''} does not exist.`); else if (fresh.has(c.id) && (!c.proof?.run || !c.proof?.expect)) e.push(`${c.id}: it finishes feature "${f.id}", so it needs "proof" with "run" and "expect".`); }
  const waits = (id, seen = new Set()) => { for (const a of by.get(id)?.after ?? []) if (!seen.has(a)) { seen.add(a); waits(a, seen); } return seen; };
  // a card that relies on a file another card changes must say which comes first. Finished cards do not count any more.
  for (const c of cards) for (const r of c.rely_on ?? []) for (const o of cards) if (o.id !== c.id && (fresh.has(c.id) || fresh.has(o.id)) && !done.has(c.id) && !done.has(o.id) && (o.change ?? []).some((f) => clash(f, r)) && !waits(c.id).has(o.id) && !waits(o.id).has(c.id)) e.push(fresh.has(c.id) ? `${c.id} relies on ${r}, which ${o.id} changes. Say with "after" which one comes first.` : `${o.id} changes ${r}, which ${c.id} relies on. Add ${c.id} to the "after" of ${o.id}, or replace ${c.id}.`);
  return e;
}
export function sideBySide(p, done = new Set()) { const open = []; for (const c of p.cards) { if (done.has(c.id) || !(c.after ?? []).every((a) => done.has(a))) continue; if (open.some((o) => (c.change ?? []).some((f) => [...o.change, ...(o.rely_on ?? [])].some((g) => clash(f, g))) || (c.rely_on ?? []).some((f) => o.change.some((g) => clash(f, g))))) continue; open.push(c); } return open.map((c) => c.id); }
