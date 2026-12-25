/** What one euro was worth on ratesFrom. */
const perEuro = { EUR: 1, USD: 1.25, GBP: 0.8 };
export const ratesFrom = '1 January 2026 (made up for this sample)';

export function rate(from, to) {
  for (const code of [from, to]) {
    if (!Object.hasOwn(perEuro, code)) throw new Error(`No rate for ${code}`);
  }
  return perEuro[to] / perEuro[from];
}
