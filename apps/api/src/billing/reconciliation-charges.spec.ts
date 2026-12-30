import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Prisma } from '@prisma/client';
import { BillingService } from './billing.service';
import type { OrderPrecharge } from './order-precharge-breakdown';
import { reconciliationCharges } from './reconciliation-charges';

const decimal = (value: string) => new Prisma.Decimal(value);
const currency = 'EUR';
const fee = (feeType: string, amount: string, snapshot: Prisma.JsonValue = {}) => ({ feeType, amount: decimal(amount), currency, snapshot });
const order: OrderPrecharge = {
  currency, prechargedAmount: decimal('14.50'),
  feeLines: [fee('SUPPLIER_WEIGHT_FREIGHT', '8'), fee('SERVICE_PROFIT', '2'), fee('FUEL', '2', { percent: '20' }),
    fee('SURCHARGE_AHS_WEIGHT', '2'), fee('SUPPLIER_REGISTRATION_FEE', '0.50')],
};
const quote = {
  total: '19.80', customerBaseFreight: '12.00', supplierBaseFreight: '8.00', fuelFee: '1.80', fuelSurcharge: { percent: '15' },
  remoteFee: '0.50', registrationFee: '0.50', surchargeItems: [{ code: 'AHS_WEIGHT', price: '5.00', cost: '3.00' }],
};

test('应扣按客户基础运费、系统燃油和结算附加费，未确认已扣按原始预扣分项', () => {
  const { receivable, deducted } = reconciliationCharges(order, quote, null);
  assert.deepEqual(receivable, { total: '19.80', items: [
    { name: '基础运费（含利润）', amount: '12.00' }, { name: '燃油附加费', amount: '1.80', rate: '15' },
    { name: '偏远附加费', amount: '0.50' }, { name: '挂号费', amount: '0.50' }, { name: '超重附加费', amount: '5.00' },
  ] });
  assert.deepEqual(deducted, { total: '14.50', items: [
    { name: '预扣基础运费（含利润）', amount: '10.00' }, { name: '预扣燃油附加费', amount: '2.00', rate: '20' },
    { name: '预扣超重附加费', amount: '2.00' }, { name: '预扣挂号费', amount: '0.50' },
  ] });
});

test('会计确认的手工调整、补扣和退款按相应方向列示，打回后只保留原预扣', () => {
  const debit = { status: 'CONFIRMED' as const, prechargedAmount: order.prechargedAmount, differenceAmount: decimal('4.50'), finalAmount: decimal('19') };
  const settled = reconciliationCharges(order, quote, debit);
  assert.equal(settled.receivable.total, '19.00');
  assert.deepEqual(settled.receivable.items.at(-1), { name: '会计确认调整', amount: '-0.80' });
  assert.equal(settled.deducted.total, '19.00');
  assert.deepEqual(settled.deducted.items.at(-1), { name: '对账补扣', amount: '4.50' });

  const refunded = reconciliationCharges(order, quote, { ...debit, differenceAmount: decimal('-2.50'), finalAmount: decimal('12') });
  assert.equal(refunded.deducted.total, '12.00');
  assert.deepEqual(refunded.deducted.items.at(-1), { name: '对账退款', amount: '-2.50' });

  const reopened = reconciliationCharges(order, quote, { ...debit, status: 'PENDING_FINANCE_CONFIRMATION', differenceAmount: null, finalAmount: null });
  assert.equal(reopened.receivable.total, '19.80');
  assert.equal(reopened.deducted.total, '14.50');
  assert.equal(reopened.deducted.items.some(item => item.name === '对账补扣'), false);
});

test('暂无供应商报价或历史费用分项缺失时保留真实已扣总额', () => {
  const charges = reconciliationCharges({ ...order, feeLines: [] }, null, null);
  assert.deepEqual(charges.receivable, { total: null, items: [] });
  assert.deepEqual(charges.deducted, { total: '14.50', items: [{ name: '下单预扣', amount: '14.50' }] });
});

test('对账详情读取已确认的计价快照及原预扣，排除已撤销的结算分项', async () => {
  const reconciliation = { id: 'r-1', status: 'CONFIRMED', prechargedAmount: order.prechargedAmount, finalAmount: decimal('19.80'), differenceAmount: decimal('5.30'),
    recalculations: [{ quoteSnapshot: { ...quote, fuelFee: '99.00' } }], sourceLine: { rawData: {}, supplierFinalCost: null, currency } };
  const row = { id: 'order', currency, prechargedAmount: order.prechargedAmount, reconciliation,
    feeLines: [
      ...order.feeLines.map(line => ({ ...line, isFinal: false })),
      { ...fee('FINAL_RECEIVABLE', '19.80', { reconciliationId: 'r-1', quoteSnapshot: quote }), isFinal: true },
      { ...fee('FINAL_RECEIVABLE', '25.00', { reconciliationId: 'r-1' }), isFinal: false },
      { ...fee('RECONCILIATION_REOPEN', '5.00', { reason: '重新核实' }), id: 'reopen-1', createdAt: new Date() },
    ] };
  const service = new BillingService({ order: { findFirst: async () => row } } as any, {} as any, {} as any);
  const detail = await service.getReconciliationOrder(row.id);
  assert.equal(detail.charges.receivable.items.find(item => item.name === '燃油附加费')?.amount, '1.80');
  assert.deepEqual(detail.charges.deducted.items.at(-1), { name: '对账补扣', amount: '5.30' });
  assert.deepEqual(detail.reopenHistory, [{ id: 'reopen-1', createdAt: row.feeLines.at(-1)?.createdAt, snapshot: { reason: '重新核实' } }]);
});
