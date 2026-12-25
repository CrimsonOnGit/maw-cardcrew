import { convert } from './length.js';

/** One row for every whole number from first to last. */
export function rows(from, to, first, last) {
  const list = [];
  for (let value = first; value <= last; value++) list.push([value, convert(value, from, to)]);
  return list;
}
