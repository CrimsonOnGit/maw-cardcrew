import { currencyName } from './lib/currencies.js';
import { rate } from './lib/rates.js';

const [value = '', from = '', to = ''] = process.argv.slice(2);
try {
  console.log(`${(Number(value) * rate(from, to)).toFixed(2)} ${currencyName(to)}`);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
