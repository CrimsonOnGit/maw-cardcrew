const factors = { t: 1000000, kg: 1000, g: 1 };

/** Converts a weight from one unit to another. */
export function convert(value, from, to) {
  for (const unit of [from, to]) {
    if (!Object.hasOwn(factors, unit)) throw new Error(`Unknown weight unit: ${unit}`);
  }
  return (value * factors[from]) / factors[to];
}

export const units = Object.keys(factors);
