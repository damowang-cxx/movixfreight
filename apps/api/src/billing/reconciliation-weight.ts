import { Prisma } from '@prisma/client';

/** Sum the actual pricing weights, including per-box rounding, not order estimates. */
export function reconciliationChargeableWeight(quote: unknown): string | null {
  const weights = (quote as { calculatedChargeableWeightsKg?: unknown } | null)?.calculatedChargeableWeightsKg;
  if (!Array.isArray(weights) || !weights.length) return null;
  try {
    const parsed = weights.map(value => new Prisma.Decimal(String(value)));
    if (parsed.some(weight => !weight.isFinite() || weight.lte(0))) return null;
    return parsed.reduce((sum, weight) => sum.plus(weight), new Prisma.Decimal(0)).toFixed(3);
  } catch { return null; }
}
