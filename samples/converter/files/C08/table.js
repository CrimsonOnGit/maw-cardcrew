import { round } from './lib/round.js';
import { rows } from './lib/table.js';

const [from = 'km', to = 'm', first = '1', last = '5'] = process.argv.slice(2);
try {
  for (const [a, b] of rows(from, to, Number(first), Number(last))) console.log(`${a} ${from} = ${round(b)} ${to}`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
