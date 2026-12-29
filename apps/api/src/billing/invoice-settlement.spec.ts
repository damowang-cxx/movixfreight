import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Prisma } from '@prisma/client';
import { invoiceSettlement, baseFreightReview } from './invoice-settlement';
import { BillingService } from './billing.service';

const raw = { source: 'fedex-xlsx', fees: [
  { label: 'Transportkosten', amount: '209.10' }, { label: 'Korting', amount: '-200.11' },
  { label: 'Brandstoftoeslag', amount: '999.00' }, { label: 'Demand Surcharge', amount: '5.40' }, { label: 'Nederland BTW 21.%', amount: '666.00' },
] };
const quote = { currency: 'EUR', supplierBaseFreight: '8.99', customerBaseFreight: '8.99', total: '12.06', fuelFee: '3.07', surchargeItems: [], surchargePrice: '0.00', calculatedChargeableWeightsKg: ['27.000'] };

test('仅基础运费判断异常；旺季后补按账单补收，燃油仍为系统金额且排除税', () => {
  assert.equal(baseFreightReview(raw, 'EUR', quote).anomaly, false);
  assert.equal(baseFreightReview(raw, 'EUR', { ...quote, supplierBaseFreight: '8' }).anomaly, true);
  assert.equal(baseFreightReview(raw, 'GBP', quote).anomaly, true);
  assert.equal(baseFreightReview(raw, 'EUR', null).anomaly, true);
  const result = invoiceSettlement(quote, raw);
  assert.equal(result.total, '17.46'); assert.equal(result.fuelFee, '3.07');
  assert.equal(result.surchargeItems[0].price, '5.40'); assert.equal(result.surchargeItems[0].source, 'INVOICE');
  assert.equal(result.invoiceSurchargeItems[0].name, '旺季附加费');
  assert.equal(invoiceSettlement(result, raw).total, '17.46');
});

test('账单同类费用优先替换客户等级报价，按费用类型聚合且不重复计收', () => {
  const bill = { source: 'fedex-xlsx', fees: [{ label: "Add'l Handling-Weight", amount: '10.80' }, { label: 'Demand Surcharge', amount: '3.00' }, { label: 'Demand Surcharge', amount: '2.40' }] };
  const result = invoiceSettlement({ ...quote, total: '42.06', surchargePrice: '30.00', surchargeItems: [{ code: 'AHS_WEIGHT', price: '30.00', cost: '10.80' }] }, bill);
  assert.equal(result.total, '28.26'); assert.equal(result.surchargePrice, '16.20');
  assert.equal(result.surchargeItems.length, 2); assert.equal(result.invoiceSurchargeItems[0].source, 'INVOICE');
  assert.equal(result.surchargeItems[0].systemPrice, '30.00'); assert.equal(result.surchargeItems[0].price, '10.80');
  assert.equal(invoiceSettlement(result, bill).total, result.total);
  assert.throws(() => invoiceSettlement(quote, { source: 'fedex-xlsx', fees: [{ label: 'Unclassified charge', amount: '10' }] }), /待分类/);
});

test('附加费缺金额按命中系统成本，明确0不回退，缺少可用成本或部分金额缺失必须核实', () => {
  const priced = { ...quote, total: '42.06', surchargePrice: '30.00', surchargeItems: [{ code: 'AHS_WEIGHT', name: '超重', price: '30.00', cost: '10.80' }] };
  const absent = invoiceSettlement(priced, { source: 'fedex-xlsx', fees: [] });
  assert.equal(absent.total, '22.86'); assert.equal(absent.surchargeItems[0].price, '10.80'); assert.equal(absent.surchargeItems[0].source, 'SYSTEM_COST');
  const missing = invoiceSettlement(priced, { source: 'fedex-xlsx', fees: [{ label: "Add'l Handling-Weight", amount: null }] });
  assert.equal(missing.total, '22.86'); assert.equal(missing.invoiceSurchargeItems[0].supplierAmount, null);
  const zero = invoiceSettlement(priced, { source: 'fedex-xlsx', fees: [{ label: "Add'l Handling-Weight", amount: '0.00' }] });
  assert.equal(zero.total, '12.06'); assert.equal(zero.surchargeItems[0].price, '0.00'); assert.equal(zero.surchargeItems[0].source, 'INVOICE');
  assert.throws(() => invoiceSettlement(quote, { source: 'fedex-xlsx', fees: [{ label: 'Demand Surcharge', amount: null }] }), /无可用系统成本/);
  assert.throws(() => invoiceSettlement(priced, { source: 'fedex-xlsx', fees: [{ label: "Add'l Handling-Weight", amount: '3.00' }, { label: "Add'l Handling-Weight", amount: null }] }), /同时存在已列和缺失金额/);
});

test('偏远账单金额替换系统偏远费且仅替换一次，燃油保持系统金额', () => {
  const priced = { ...quote, total: '17.06', remoteFee: '5.00' };
  const result = invoiceSettlement(priced, { source: 'fedex-xlsx', fees: [{ label: 'Out of Delivery Area Tier B', amount: '8.00' }, { label: 'Brandstoftoeslag', amount: '999.00' }] });
  assert.equal(result.total, '20.06'); assert.equal(result.remoteFee, '0.00'); assert.equal(result.fuelFee, '3.07'); assert.equal(result.surchargeItems[0].price, '8.00');
  assert.equal(invoiceSettlement(result, { source: 'fedex-xlsx', fees: [{ label: 'Out of Delivery Area Tier B', amount: '8.00' }] }).total, '20.06');
});

function confirmationFixture(baseCost = '8.99') {
  const d = (value: string) => new Prisma.Decimal(value);
  const wallet = { id: 'wallet', currency: 'EUR', balance: d('100') };
  const order: any = { id: 'o', orderNo: 'ORD', customerId: 'c', serviceId: 's', currency: 'EUR', createdAt: new Date('2026-11-30T10:00:00Z'), shipmentStatus: 'GENERATED', feeStatus: 'RECONCILIATION_PENDING', finalChargeableWeightKg: d('26.2'), supplierActualWeightKg: d('13.8'), service: { measurementMethod: 'PER_SHIPMENT' }, boxes: [{ id: 'box', weightKg: d('13.8'), lengthCm: d('65'), widthCm: d('52'), heightCm: d('39') }], customer: { id: 'c', customerNo: 'CUS', username: 'C', status: 'NORMAL', wallets: [wallet] } };
  const record: any = { id: 'r', orderId: 'o', currency: 'EUR', prechargedAmount: d('12.06'), status: 'PENDING_FINANCE_CONFIRMATION', order, sourceLine: { rawData: raw }, recalculations: [{ id: 'old' }] };
  const ledgers: any[] = []; const saved: any[] = [];
  const tx: any = {
    orderReconciliation: { findUnique: async () => record, update: async ({ data }: any) => Object.assign(record, data) },
    orderPriceRecalculation: { create: async ({ data }: any) => { const result = { id: `recalc-${saved.length}`, ...data }; saved.push(result); return result; } },
    customerWallet: { update: async ({ data }: any) => Object.assign(wallet, data) },
    walletLedger: { create: async ({ data }: any) => ledgers.push(data) }, customer: { update: async () => ({}) }, order: { update: async ({ data }: any) => Object.assign(order, data) },
  };
  const service = new BillingService({ $transaction: async (run: any) => run(tx) } as any, { evaluateInTransaction: async () => {} } as any, { quote: async () => ({ ...quote, supplierBaseFreight: baseCost }) } as any);
  return { service, record, order, ledgers, wallet, saved };
}

test('确认时重新计算后补费用，过期金额拒绝；成功只补扣差额一次且保存最终分项供导出', async () => {
  const f = confirmationFixture();
  await assert.rejects(f.service.confirmReconciliation('r', { finalReceivableAmount: '12.06', expectedCalculatedAmount: '12.06' }, 'finance'), /应收金额已更新/);
  assert.equal(f.ledgers.length, 0);
  await f.service.confirmReconciliation('r', { finalReceivableAmount: '17.46', expectedCalculatedAmount: '17.46' }, 'finance');
  assert.equal(f.ledgers.length, 1); assert.equal(f.ledgers[0].amount.toFixed(2), '-5.40'); assert.equal(f.wallet.balance.toFixed(2), '94.60');
  assert.equal(f.saved[0].quoteSnapshot.fuelFee, '3.07'); assert.equal(f.saved[0].quoteSnapshot.surchargeItems[0].name, '旺季附加费');
  const finalLine = f.order.feeLines.create;
  assert.equal(finalLine.snapshot.settlementSnapshotVersion, 1);
  assert.equal(finalLine.snapshot.recalculationId, f.saved[0].id);
  assert.deepEqual(finalLine.snapshot.quoteSnapshot.calculatedChargeableWeightsKg, ['27.000']);
  assert.equal(finalLine.amount.toFixed(2), '17.46');
  await assert.rejects(f.service.confirmReconciliation('r', { finalReceivableAmount: '17.46', expectedCalculatedAmount: '17.46' }, 'finance'), /已处理/);
  assert.equal(f.ledgers.length, 1);
});

test('会计手工调价必须备注；退款、零差额和最终分项快照与确认金额一致', async () => {
  const f = confirmationFixture();
  await assert.rejects(f.service.confirmReconciliation('r', { finalReceivableAmount: '10.00', expectedCalculatedAmount: '17.46' }, 'finance'), /确认备注/);
  assert.equal(f.saved.length, 0); assert.equal(f.ledgers.length, 0);
  await f.service.confirmReconciliation('r', { finalReceivableAmount: '10.00', expectedCalculatedAmount: '17.46', confirmationNote: '核实后减免' }, 'finance');
  assert.equal(f.ledgers[0].type, 'RECONCILIATION_REFUND');
  assert.equal(f.ledgers[0].amount.toFixed(2), '2.06'); assert.equal(f.wallet.balance.toFixed(2), '102.06');
  assert.equal(f.record.finalAmount.toFixed(2), '10.00');
  assert.equal(f.order.feeLines.create.snapshot.quoteSnapshot.total, '17.46');
  assert.equal(f.order.feeLines.create.snapshot.confirmationNote, '核实后减免');
  const zero = confirmationFixture(); zero.record.prechargedAmount = new Prisma.Decimal('17.46');
  await zero.service.confirmReconciliation('r', { finalReceivableAmount: '17.46', expectedCalculatedAmount: '17.46' }, 'finance');
  assert.equal(zero.ledgers.length, 0); assert.equal(zero.wallet.balance.toFixed(2), '100.00');
  for (const amount of ['-1', '1.001', 'NaN', 'Infinity']) {
    await assert.rejects(confirmationFixture().service.confirmReconciliation('r', { finalReceivableAmount: amount, expectedCalculatedAmount: '17.46' }, 'finance'), /非负金额/);
  }
});

test('异常必须明确确认，绕过前端或仅确认正常时服务端仍阻止异常扣款', async () => {
  const f = confirmationFixture('8.00');
  await assert.rejects(f.service.confirmReconciliation('r', { finalReceivableAmount: '17.46', expectedCalculatedAmount: '17.46' }, 'finance'), /基础运费存在异常/);
  assert.equal(f.ledgers.length, 0); assert.equal(f.saved.length, 0);
  await f.service.confirmReconciliation('r', { finalReceivableAmount: '17.46', expectedCalculatedAmount: '17.46', acknowledgeBaseCostAnomaly: true }, 'finance');
  assert.equal(f.ledgers.length, 1);
});
