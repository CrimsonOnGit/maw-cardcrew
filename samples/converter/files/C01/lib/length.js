const factors = { km: 1000, m: 1, cm: 0.01 };

/** Converts a length from one unit to another. */
export function convert(value, from, to) {
  for (const unit of [from, to]) {
    if (!Object.hasOwn(factors, unit)) throw new Error(`Unknown length unit: ${unit}`);
  }
  return (value * factors[from]) / factors[to];
}

export const units = Object.keys(factors);
