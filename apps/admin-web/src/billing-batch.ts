export type BillingConfirmation = {
  orderId: string;
  reconciliationId: string;
  orderNo: string;
  trackingNumber?: string | null;
  currency: string;
  prechargedAmount: string;
  finalReceivableAmount: string;
  differenceAmount: string;
  baseCostAnomaly: boolean;
  baseCostAnomalyReason?: string | null;
  expectedCalculatedAmount: string;
};

function cents(value: string): bigint {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) throw new Error('账单金额无效，请先核对金额');
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

function amount(value: bigint): string {
  const absolute = value < 0n ? -value : value;
  return `${value < 0n ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
}

export function prepareBillingConfirmation(detail: any): BillingConfirmation {
  const order = detail.order;
  const reconciliation = detail.reconciliation;
  if (!order || order.shipmentStatus === 'CANCELLED' || order.feeStatus === 'REFUNDED') throw new Error('订单已取消或已退款');
  if (reconciliation?.status !== 'PENDING_FINANCE_CONFIRMATION') throw new Error('账单当前处于非待确认状态，请刷新列表');
  if (order.currency !== reconciliation.currency) throw new Error('订单与对账币种不一致');
  if (detail.quoteError) throw new Error(detail.quoteError);
  const final = [1, 2].includes(detail.quote?.invoiceSettlementVersion) ? detail.quote.total : reconciliation.recalculations?.[0]?.calculatedAmount ?? detail.quote?.total;
  if (final == null) throw new Error(detail.quoteError ?? '缺少有效重算应收，请先在详情中重算费用');
  const finalCents = cents(String(final));
  const prechargedCents = cents(String(reconciliation.prechargedAmount));
  return {
    orderId: order.id, reconciliationId: reconciliation.id, orderNo: order.orderNo,
    trackingNumber: order.carrierTrackingNumber, currency: reconciliation.currency,
    prechargedAmount: amount(prechargedCents), finalReceivableAmount: amount(finalCents),
    differenceAmount: amount(finalCents - prechargedCents),
    expectedCalculatedAmount: String(detail.quote?.total ?? final),
    baseCostAnomaly: Boolean(detail.cost?.baseReview?.anomaly),
    baseCostAnomalyReason: detail.cost?.baseReview?.reason,
  };
}

export function summarizeBillingConfirmations(items: BillingConfirmation[]) {
  const totals = new Map<string, { debit: bigint; refund: bigint }>();
  for (const item of items) {
    const difference = cents(item.finalReceivableAmount) - cents(item.prechargedAmount);
    const total = totals.get(item.currency) ?? { debit: 0n, refund: 0n };
    if (difference > 0n) total.debit += difference;
    if (difference < 0n) total.refund -= difference;
    totals.set(item.currency, total);
  }
  return [...totals].map(([currency, total]) => ({
    currency, debit: amount(total.debit), refund: amount(total.refund),
  }));
}

export type BillingRecalculationItem = {
  orderId: string;
  orderNo: string;
  trackingNumber?: string | null;
  status: 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  currency?: string;
  calculatedAmount?: string;
  asOfDate?: string;
  error?: string;
};

export async function recalculateBillingOrdersSequentially(
  entries: Array<{ id: string; orderNo: string; carrierTrackingNumber?: string | null }>,
  handlers: {
    load: (orderId: string) => Promise<any>;
    recalculate: (reconciliationId: string) => Promise<any>;
    recalculateBeforeInvoice: (orderId: string) => Promise<any>;
    progress: (items: BillingRecalculationItem[]) => void;
    errorMessage: (error: unknown) => string;
  },
) {
  const items: BillingRecalculationItem[] = [...new Map(entries.map((entry) => [entry.id, entry])).values()]
    .map((entry) => ({ orderId: entry.id, orderNo: entry.orderNo, trackingNumber: entry.carrierTrackingNumber, status: 'PENDING' }));
  const report = () => handlers.progress(items.map((item) => ({ ...item })));
  report();
  for (let index = 0; index < items.length; index++) {
    items[index] = { ...items[index], status: 'RUNNING' };
    report();
    try {
      const detail = await handlers.load(items[index].orderId);
      items[index] = { ...items[index], asOfDate: detail.order?.createdAt };
      if (!detail.order || detail.order.shipmentStatus === 'CANCELLED' || detail.order.feeStatus === 'REFUNDED') throw new Error('订单已取消或已退款');
      let result;
      if (detail.reconciliation?.status === 'PENDING_FINANCE_CONFIRMATION') {
        result = await handlers.recalculate(detail.reconciliation.id);
      } else if (!detail.reconciliation && detail.canRecalculateBeforeInvoice) {
        result = await handlers.recalculateBeforeInvoice(items[index].orderId);
      } else {
        throw new Error('只有待供应商账单或待会计核对的运单可以重算');
      }
      // A valid saved result is required; a quote preview alone is insufficient.
      if (!result.id || result.calculatedAmount == null || !result.asOfDate) throw new Error('未收到已保存的重算结果，请刷新详情核查');
      const calculatedAmount = amount(cents(String(result.calculatedAmount)));
      items[index] = { ...items[index], status: 'SUCCEEDED', calculatedAmount, currency: detail.order.currency, asOfDate: result.asOfDate };
    } catch (error) {
      items[index] = { ...items[index], status: 'FAILED', error: handlers.errorMessage(error) };
    }
    report();
  }
  return items;
}
