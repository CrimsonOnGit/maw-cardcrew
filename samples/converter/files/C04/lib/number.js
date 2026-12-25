/** Reads a number as people type it: 1.5 and 1,5 mean the same. */
export function readNumber(text) {
  if (!/^-?\d+([.,]\d+)?$/.test(text)) throw new Error(`Not a number: ${text}`);
  return Number(text.replace(',', '.'));
}
