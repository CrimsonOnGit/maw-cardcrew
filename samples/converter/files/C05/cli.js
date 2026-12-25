import * as length from './lib/length.js';
import { readNumber } from './lib/number.js';
import * as temperature from './lib/temperature.js';
import * as weight from './lib/weight.js';

const [value = '', from = '', to = ''] = process.argv.slice(2);
try {
  const kind = [length, weight, temperature].find((k) => k.units.includes(from));
  if (!kind) throw new Error(`Unknown unit: ${from}`);
  console.log(`${kind.convert(readNumber(value), from, to)} ${to}`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
