import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { prepareBillingConfirmation, summarizeBillingConfirmations, recalculateBillingOrdersSequentially, type BillingRecalculationItem } from '../src/billing-batch';

function detail(finalAmount: string | null = '9.50', prechargedAmount = '8.00', currency = 'EUR') {
  return {
    order: { id: 'order', orderNo: 'ORD-1', currency, shipmentStatus: 'GENERATED', feeStatus: 'RECONCILIATION_PENDING' },
    reconciliation: { id: 'reconciliation', status: 'PENDING_FINANCE_CONFIRMATION', currency, prechargedAmount, recalculations: [] },
    quote: finalAmount == null ? null : { total: finalAmount },
  };
}

test('批量确认采用有效重算应收，缺少报价时保持待核对', () => {
  const ready = prepareBillingConfirmation(detail());
  assert.equal(ready.finalReceivableAmount, '9.50');
  assert.equal(ready.differenceAmount, '1.50');
  const saved: any = detail('11.00');
  saved.reconciliation.recalculations = [{ calculatedAmount: '10.00' }];
  assert.equal(prepareBillingConfirmation(saved).finalReceivableAmount, '10.00');
  assert.throws(() => prepareBillingConfirmation(detail(null)), /缺少有效重算/);
  for (const amount of ['NaN', '-1.00', '1.001']) assert.throws(() => prepareBillingConfirmation(detail(amount)), /金额无效/);
});

test('取消、退款、已确认或币种冲突的账单不能进入批量结算', () => {
  const cancelled = detail();
  cancelled.order.shipmentStatus = 'CANCELLED';
  assert.throws(() => prepareBillingConfirmation(cancelled), /已取消/);
  const refunded = detail();
  refunded.order.feeStatus = 'REFUNDED';
  assert.throws(() => prepareBillingConfirmation(refunded), /已退款/);
  const confirmed = detail();
  confirmed.reconciliation.status = 'CONFIRMED';
  assert.throws(() => prepareBillingConfirmation(confirmed), /非待确认/);
  const mismatch = detail();
  mismatch.order.currency = 'GBP';
  assert.throws(() => prepareBillingConfirmation(mismatch), /币种不一致/);
});

test('后补费用结算优先采用最新预览，异常标识与确认金额传给服务端，旧重算不会漏收旺季费', () => {
  const value: any = detail('17.46', '12.06');
  value.quote.invoiceSettlementVersion = 1;
  value.reconciliation.recalculations = [{ calculatedAmount: '12.06' }];
  value.cost = { baseReview: { anomaly: false, difference: '0.00' } };
  const clean = prepareBillingConfirmation(value);
  assert.equal(clean.finalReceivableAmount, '17.46'); assert.equal(clean.differenceAmount, '5.40');
  assert.equal(clean.expectedCalculatedAmount, '17.46'); assert.equal(clean.baseCostAnomaly, false);
  value.quote.invoiceSettlementVersion = 2; value.quote.total = '22.86';
  assert.equal(prepareBillingConfirmation(value).finalReceivableAmount, '22.86');
  value.cost.baseReview = { anomaly: true, reason: '基础运费不一致' };
  assert.equal(prepareBillingConfirmation(value).baseCostAnomaly, true);
  value.quoteError = '缺少报价规则';
  assert.throws(() => prepareBillingConfirmation(value), /缺少报价规则/);
});

test('批量补扣退款分币种汇总，金额精确到分', () => {
  const items = [
    prepareBillingConfirmation(detail('9.50', '8.00')),
    prepareBillingConfirmation(detail('8.00', '9.50')),
    prepareBillingConfirmation(detail('3.30', '3.00', 'GBP')),
    prepareBillingConfirmation(detail('0.20', '0.10', 'GBP')),
    prepareBillingConfirmation(detail('90071992547409.92', '90071992547409.91')),
  ];
  assert.equal(items[4].differenceAmount, '0.01');
  assert.deepEqual(summarizeBillingConfirmations(items), [
    { currency: 'EUR', debit: '1.51', refund: '1.50' },
    { currency: 'GBP', debit: '0.40', refund: '0.00' },
  ]);
});

test('勾选提单逐票重算，单票失败继续后续，成功金额取已保存结果且逐票报告进度', async () => {
  const calls: string[] = [];
  const progress: BillingRecalculationItem[][] = [];
  const entries = ['a', 'b', 'c'].map(id => ({ id, orderNo: `ORD-${id}` }));
  const results = await recalculateBillingOrdersSequentially([...entries, entries[0]], {
    load: async (id) => { calls.push(`load-${id}`); return { ...detail(), order: { ...detail().order, id }, reconciliation: { ...detail().reconciliation, id } }; },
    recalculate: async (id) => {
      calls.push(`recalculate-${id}`);
      if (id === 'b') throw new Error('缺少每箱最终收费重');
      return { id: `saved-${id}`, calculatedAmount: '15.23', asOfDate: id === 'a' ? '2026-11-30T19:37:45.678Z' : '2026-12-01T09:15:00.000Z' };
    },
    recalculateBeforeInvoice: async () => { throw new Error('不应调用预估重算'); },
    progress: items => progress.push(items), errorMessage: error => (error as Error).message,
  });
  assert.deepEqual(calls, ['load-a', 'recalculate-a', 'load-b', 'recalculate-b', 'load-c', 'recalculate-c']);
  assert.deepEqual(results.map(item => item.status), ['SUCCEEDED', 'FAILED', 'SUCCEEDED']);
  assert.equal(results[0].calculatedAmount, '15.23');
  assert.equal(results[0].asOfDate, '2026-11-30T19:37:45.678Z');
  assert.equal(results[2].asOfDate, '2026-12-01T09:15:00.000Z');
  assert.match(results[1].error!, /缺少/);
  assert.equal(progress.length, 7);
  assert.ok(progress[0].every(item => item.status === 'PENDING'));
  assert.equal(progress[1][0].status, 'RUNNING');
});

test('批量重算区分待账单和待会计核对的运单，拒绝不可重算状态', async () => {
  const calls: string[] = [];
  const results = await recalculateBillingOrdersSequentially(['cancelled', 'confirmed', 'missing', 'preview', 'estimate'].map(id => ({ id, orderNo: id })), {
    load: async (id) => ({
      order: { ...detail().order, shipmentStatus: id === 'cancelled' ? 'CANCELLED' : 'GENERATED' },
      reconciliation: id === 'missing' || id === 'estimate' ? null : { id, status: id === 'confirmed' ? 'CONFIRMED' : 'PENDING_FINANCE_CONFIRMATION' },
      canRecalculateBeforeInvoice: id === 'estimate',
    }),
    recalculate: async (id) => { calls.push(id); return { quote: { total: '99.00' } }; },
    recalculateBeforeInvoice: async (id) => { calls.push(id); return { id: 'estimate-1', calculatedAmount: '15.23', asOfDate: '2026-11-30T19:37:45.678Z' }; },
    progress: () => {}, errorMessage: error => (error as Error).message,
  });
  assert.deepEqual(calls, ['preview', 'estimate']);
  assert.deepEqual(results.map(item => item.status), ['FAILED', 'FAILED', 'FAILED', 'FAILED', 'SUCCEEDED']);
  assert.match(results[3].error!, /未收到已保存/);
  assert.equal(results[4].calculatedAmount, '15.23');
});
