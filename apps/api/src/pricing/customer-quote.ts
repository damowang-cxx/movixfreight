/** Keep supplier costs, profit rules, and pricing configuration out of customer responses. */
export function customerQuoteView(quote: { currency: string; countryCode: string; calculatedChargeableWeightsKg: Array<string | { toString(): string }>; total: string }) {
  return {
    currency: quote.currency,
    countryCode: quote.countryCode,
    calculatedChargeableWeightsKg: quote.calculatedChargeableWeightsKg.map((weight) => weight.toString()),
    total: quote.total,
  };
}
