type MatrixVersion = { currency: string; effectiveFrom: Date; effectiveTo: Date | null };
type MatrixCost = MatrixVersion & { id: string; carrierServiceCode: string | null; status: string };

/** Preview sources never restrict the cost selected by the live quote path. */
export function profitMatrixCosts<T extends MatrixCost>(driver: string, version: MatrixVersion, costs: T[], source: T | null): T[] {
  if (driver !== 'NEXTSLS_DPD_UK') return source ? [source] : [];
  return costs.filter(cost => ['001', '002'].includes(cost.carrierServiceCode ?? '')
    && cost.currency === version.currency
    && ['ACTIVE', 'SCHEDULED'].includes(cost.status)
    && (!version.effectiveTo || cost.effectiveFrom <= version.effectiveTo)
    && (!cost.effectiveTo || cost.effectiveTo >= version.effectiveFrom))
    .sort((a, b) => a.carrierServiceCode!.localeCompare(b.carrierServiceCode!) || b.effectiveFrom.getTime() - a.effectiveFrom.getTime());
}
