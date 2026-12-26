// Modules: the parts of a project, such as "Battle" or "Shop". Each plan names its own.
import type { Card, Must } from './plan-types.ts';

const SIZE = {
  letters: 30,
  fresh: 6, // so many new names fit on one page and into one head
  cards: 6, // a smaller plan needs no order
};
const plain = (name: string): string => name.trim().replace(/\s+/g, ' ');

/** One name for one module: spelled as it was first, and a card that takes over stays where the old one was. */
export function nameModules(old: Card[], news: Card[]): Card[] {
  const known = new Map<string, string>(),
    spelled = (name: string): string => {
      const key = name.toLowerCase();
      if (name && !known.has(key)) known.set(key, name);
      return known.get(key) ?? '';
    };
  for (const { module } of old) spelled(module);
  return news.map((card) => ({ ...card, module: spelled(plain(card.module) || (old.find(({ id }) => id === card.replaces)?.module ?? '')) }));
}

/** Only a plan for a goal or a stage has to sort all of its cards. */
export function checkModules(old: Card[], news: Card[], must: Must): string[] {
  const problems: string[] = [],
    known = new Set(old.map(({ module }) => module)),
    names = [...new Set(news.map(({ module }) => module))].filter(Boolean),
    fresh = names.filter((name) => !known.has(name)),
    without = news.filter(({ module }) => !module).map(({ id }) => id);
  if ((must.first !== undefined || must.later) && news.length >= SIZE.cards && without.length)
    problems.push(
      `${without.join(', ')}: "module" is missing. Say on each card which part of the project it belongs to, in one or two words that your user understands, such as "module": "Battle". A plan needs about 3 to ${SIZE.fresh} of them.`,
    );
  if (fresh.length > SIZE.fresh)
    problems.push(`The plan brings ${fresh.length} new modules: ${fresh.join(', ')}. Your user loses track of so many. Use at most ${SIZE.fresh}.`);
  for (const { id, module } of news)
    if (module.length > SIZE.letters && !known.has(module))
      problems.push(`${id}: "module" is too long. Use one or two words, at most ${SIZE.letters} letters.`);
  return problems;
}
