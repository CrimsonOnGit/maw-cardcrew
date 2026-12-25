const toCelsius = { C: (v) => v, F: (v) => ((v - 32) * 5) / 9, K: (v) => v - 273.15 };
const fromCelsius = { C: (v) => v, F: (v) => (v * 9) / 5 + 32, K: (v) => v + 273.15 };

/** Converts a temperature from one unit to another. */
export function convert(value, from, to) {
  for (const unit of [from, to]) {
    if (!Object.hasOwn(toCelsius, unit)) throw new Error(`Unknown temperature unit: ${unit}`);
  }
  return fromCelsius[to](toCelsius[from](value));
}

export const units = Object.keys(toCelsius);
