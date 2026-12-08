// Always put a plain decimal back in the field, even for very small amounts.
export const formatGrams = new Intl.NumberFormat('en', {
  useGrouping: false,
  maximumSignificantDigits: 21,
}).format

// Keep small recorded amounts while hiding rounding noise from adding decimals.
export const formatTotalGrams = new Intl.NumberFormat('en', { maximumSignificantDigits: 12 }).format

export function parseGrams(input: string): number | null {
  const decimal = input.trim().replace(',', '.')
  if (!/^(?:\d*\.)?\d+$/.test(decimal)) return null
  const grams = Number(decimal)
  return Number.isFinite(grams) && grams > 0 ? grams : null
}
