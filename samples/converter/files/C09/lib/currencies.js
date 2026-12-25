const names = { EUR: 'Euro', USD: 'US dollar', GBP: 'British pound' };

/** The full name of a currency. */
export function currencyName(code) {
  if (!Object.hasOwn(names, code)) throw new Error(`Unknown currency: ${code}`);
  return names[code];
}
