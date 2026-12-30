import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Prisma } from '@prisma/client';
import { BillingService } from './billing.service';
import { PricingService } from '../pricing/pricing.service';
import { validateRules } from '../pricing/surcharge-rules';

function fixture() {
  const d = (v: string | number) => new Prisma.Decimal(v);
  const createdAt = new Date('2026-11-30T19:37:45.678Z');
  const originalSnapshot = { rules: validateRules([{ code: 'AHS_WEIGHT', enabled: true, formula: '{weight} > 100', unit: 'PER_BOX', cost: '1', price: '2', levelPrices: {} }]) };
  const serviceConfig: any = { enabled: true, code: 's', supplierId: 'supplier', billingMethod: 'MAX_ACTUAL_OR_VOLUMETRIC', measurementMethod: 'PER_BOX', volumetricDivisor: d(5000), remoteFeeEnabled: true, remoteFeeAmount: d(0), remoteAreaTemplate: { rules: [{ countryCode: 'ES', ruleType: 'EXACT', ruleValue: '28906' }] }, supplier: { enabled: true, carrier: { enabled: true, name: 'FedEx', fuelSurcharges: [{ percent: d(0) }] } }, overweightRule: { version: 1, rules: validateRules([{ code: 'AHS_WEIGHT', enabled: true, formula: '{chargeable_weight} > 26.5', unit: 'PER_BOX', cost: '10.80', price: '37', levelPrices: { gold: '30' } }]) } };
  serviceConfig.overweightRule.rules[0] = validateRules([{ code: 'AHS_WEIGHT', enabled: true, formula: '{chargeable_weight} > 100', unit: 'PER_BOX', cost: '1', price: '2', levelPrices: {} }])[0];
  let step = '0.5'; let rate = '2'; let profit = '1';
  const datedCalls: string[] = [];
  const assertDate = (date: Date, source: string) => { assert.equal(date.toISOString(), createdAt.toISOString()); datedCalls.push(source); };
  const pricing = new PricingService({
    country: { createMany: async () => ({}), findFirst: async () => ({ code: 'ES' }) },
    service: { findUnique: async ({ include }: any) => { assertDate(include.supplier.include.carrier.include.fuelSurcharges.where.effectiveFrom.lte, 'fuel'); return serviceConfig; } },
    customerLevelAssignment: { findMany: async ({ where }: any) => { assertDate(where.effectiveFrom.lte, 'level'); return [{ customerLevelId: 'gold' }]; } },
    supplierCostVersion: { findMany: async ({ where }: any) => {
      assertDate(where.effectiveFrom.lte, 'cost');
      assert.equal(where.supplierConnectionId, 'supplier');
      return [{ versionNo: 'cost-current', currency: 'EUR', minWeightKg: d(0), maxWeightKg: d(100), minBoxes: 1, maxBoxes: 10, weightRoundingStepKg: d(step), rows: [{ countryCode: 'ES', postcodeRuleType: 'DEFAULT', postcodeRuleStart: '', minimumPerBox: d(0), minimumPerShipment: d(0), registrationFee: d('0.5'), operationFeePerKg: d('0.1'), tiers: [{ minKg: d(0), maxKg: d(100), fixedAmount: d(rate), billingUnit: 'PER_KG' }] }] }];
    } },
  } as any);
  (pricing as any).resolveProfitVersion = async (_c: string, _s: string, _country: string, date: Date) => { assertDate(date, 'profit'); return { version: { versionNo: 'profit-current', id: 'p', scope: 'DEFAULT' }, row: { countryCode: 'ES', mode: 'FIXED_AMOUNT', value: d(profit) } }; };
  const order: any = { id: 'o', orderNo: 'ORD', createdAt, customerId: 'c', serviceId: 's', recipientCountryCode: 'ES', recipientPostcode: '28906', currency: 'EUR', shipmentStatus: 'GENERATED', feeStatus: 'RECONCILIATION_PENDING', finalChargeableWeightKg: d('26.2'), supplierActualWeightKg: d('13.8'), service: { measurementMethod: 'PER_BOX' }, feeLines: [{ snapshot: originalSnapshot }], boxes: [{ id: 'box', boxNo: 'BOX-1', weightKg: d('13.8'), lengthCm: d(65), widthCm: d(52), heightCm: d(39), finalChargeableWeightKg: d('26.2') }] };
  const reconciliation: any = { id: 'r', orderId: 'o', order, status: 'PENDING_FINANCE_CONFIRMATION', sourceLine: { rawData: { source: 'fedex-xlsx', packages: [], fees: [] } } };
  const saved: any[] = [];
  const state = { beforeSave: () => {}, reconciliation: null as typeof reconciliation | null };
  const currentOrder = async () => ({ ...order, reconciliation: state.reconciliation });
  const tx: any = {
    order: { findUnique: currentOrder },
    orderReconciliation: { findUniqueOrThrow: async () => reconciliation },
    orderBox: { update: async ({ data }: any) => { order.boxes[0].finalChargeableWeightKg = d(data.finalChargeableWeightKg); } },
    orderPriceRecalculation: { create: async ({ data }: any) => {
      const result = { id: `recalc-${saved.length}`, createdAt: new Date('2026-12-02T10:00:00Z'), ...data };
      saved.push(result);
      return result;
    } },
  };
  const prisma: any = {
    order: {
      findUnique: currentOrder,
      findFirst: async () => ({ ...await currentOrder(), priceRecalculations: saved.slice(-1) }),
    },
    orderReconciliation: { findUnique: async () => reconciliation },
    $transaction: async (run: any) => { state.beforeSave(); return run(tx); },
  };
  const billing = new BillingService(prisma, {} as any, pricing);
  return { billing, order, reconciliation, serviceConfig, saved, datedCalls, originalSnapshot, state, update: () => { step = '1'; rate = '3'; profit = '9'; serviceConfig.remoteFeeAmount = d(5); serviceConfig.supplier.carrier.fuelSurcharges[0].percent = d(10); serviceConfig.overweightRule.rules = validateRules([{ code: 'AHS_WEIGHT', enabled: true, formula: '{chargeable_weight} > 26.5', unit: 'PER_BOX', cost: '10.80', price: '37', levelPrices: { gold: '30' } }]); } };
}

test('待账单运单按下单箱数据和原日期重算，原预扣保留，收到发票后使用账单计价', async () => {
  const f = fixture();
  f.order.shipmentStatus = 'SUBMITTED';
  f.order.feeStatus = 'PRECHARGED';
  f.order.estimatedChargeableKg = new Prisma.Decimal('30.3');
  f.order.prechargedAmount = new Prisma.Decimal('55.00');
  f.order.supplierRouteSnapshot = { boxEstimatedChargeableKg: [{ boxNo: 'BOX-1', estimatedChargeableKg: '30.3' }] };
  const before = await f.billing.recalculateBeforeInvoice('o', 'finance');
  assert.equal(before.reconciliationId, null);
  assert.equal(before.asOfDate.toISOString(), f.order.createdAt.toISOString());
  assert.deepEqual(before.chargeableWeightsKg, ['30.500']);
  assert.equal((before.quoteSnapshot as any).weightFreight, '61.00');
  f.update();
  const updated = await f.billing.recalculateBeforeInvoice('o', 'finance');
  const quote = updated.quoteSnapshot as any;
  assert.equal(quote.weightCalculation.basis, 'ORDER');
  assert.deepEqual(updated.chargeableWeightsKg, ['31.000']);
  assert.equal(quote.weightFreight, '93.00');
  assert.equal(quote.serviceProfit, '9.00');
  assert.equal(quote.fuelFee, '10.20');
  assert.equal(quote.surchargePrice, '30.00');
  assert.equal(updated.createdById, 'finance');
  assert.equal(f.order.feeStatus, 'PRECHARGED');
  assert.equal(f.order.boxes[0].finalChargeableWeightKg.toString(), '26.2');
  assert.equal(f.order.feeLines[0].snapshot, f.originalSnapshot);
  assert.ok(['fuel', 'cost', 'profit', 'level'].every(source => f.datedCalls.includes(source)));
  const estimate = await f.billing.getReconciliationOrder('o');
  assert.equal(estimate.reconciliation, null);
  assert.equal(estimate.charges.receivable.total, updated.calculatedAmount.toString());
  assert.equal(estimate.charges.deducted.total, '55.00');
  assert.equal(estimate.canRecalculateBeforeInvoice, true);
  assert.equal(estimate.preInvoiceRecalculatedAt, updated.createdAt);

  f.order.feeStatus = 'RECONCILIATION_PENDING';
  f.state.reconciliation = { ...f.reconciliation, recalculations: [] };
  const invoiced = await f.billing.getReconciliationOrder('o');
  assert.equal(invoiced.preInvoiceRecalculatedAt, undefined);
  assert.equal(invoiced.canRecalculateBeforeInvoice, false);
  assert.equal(invoiced.systemChargeableWeightKg, '27.000');
  assert.equal((invoiced.quote as any).weightCalculation.basis, 'SUPPLIER_BILL');
});

test('待账单重算拒绝已退款、已取消及计算期间到达供应商账单的运单', async () => {
  const f = fixture();
  f.order.feeStatus = 'REFUNDED';
  await assert.rejects(f.billing.recalculateBeforeInvoice('o', 'finance'), /待供应商账单/);
  f.order.feeStatus = 'PRECHARGED';
  f.order.shipmentStatus = 'CANCELLED';
  await assert.rejects(f.billing.recalculateBeforeInvoice('o', 'finance'), /待供应商账单/);
  f.order.shipmentStatus = 'SUBMITTED';
  f.state.beforeSave = () => { f.state.reconciliation = f.reconciliation; };
  await assert.rejects(f.billing.recalculateBeforeInvoice('o', 'finance'), /运单状态已变化/);
  assert.equal(f.saved.length, 0);
});

test('更新配置后重算覆盖进位、成本、利润、燃油、偏远及等级附加费，固定使用精确下单时间', async () => {
  const f = fixture();
  const before = await f.billing.recalculate('r', {}, 'finance');
  assert.equal(before.quote.weightFreight, '53.00');
  assert.equal(before.quote.surchargePrice, '0.00');
  f.update();
  const after = await f.billing.recalculate('r', { asOfDate: '2030-01-01' } as any, 'finance');
  assert.equal(after.asOfDate.toISOString(), f.order.createdAt.toISOString());
  assert.deepEqual(after.quote.calculatedChargeableWeightsKg, ['27.000']);
  assert.equal(after.quote.weightFreight, '81.00');
  assert.equal(after.quote.serviceProfit, '9.00');
  assert.equal(after.quote.fuelFee, '9.00');
  assert.equal(after.quote.remoteFee, '5.00');
  assert.equal(after.quote.surchargeCost, '10.80');
  assert.equal(after.quote.surchargePrice, '10.80');
  assert.equal(after.quote.surchargeItems[0].systemPrice, '30.00');
  assert.equal(after.quote.supplierTotalCost, '95.00');
  assert.equal(after.calculatedAmount, '118.00');
  assert.equal(f.saved.length, 2);
  assert.equal(f.saved[0].quoteSnapshot.weightFreight, '53.00');
  assert.equal(f.saved[1].quoteSnapshot.surchargeSnapshot.rules[0].cost, '10.80');
  assert.equal(f.order.feeLines[0].snapshot, f.originalSnapshot);
  assert.ok(['fuel', 'cost', 'profit', 'level'].every(source => f.datedCalls.includes(source)));
  f.serviceConfig.overweightRule.rules[0].enabled = false;
  assert.equal((await f.billing.recalculate('r', {}, 'finance')).quote.surchargePrice, '0.00');
});

test('重算拒绝取消、退款、已确认和缺少每箱收费重的订单，失败不保存结果', async () => {
  const f = fixture();
  f.order.shipmentStatus = 'CANCELLED';
  await assert.rejects(f.billing.recalculate('r', {}, 'finance'), /取消/);
  f.order.shipmentStatus = 'GENERATED'; f.order.feeStatus = 'REFUNDED';
  await assert.rejects(f.billing.recalculate('r', {}, 'finance'), /退款/);
  f.order.feeStatus = 'RECONCILIATION_PENDING'; f.reconciliation.status = 'CONFIRMED';
  await assert.rejects(f.billing.recalculate('r', {}, 'finance'), /待会计确认/);
  f.reconciliation.status = 'PENDING_FINANCE_CONFIRMATION'; f.order.boxes[0].finalChargeableWeightKg = null;
  f.order.finalChargeableWeightKg = null;
  await assert.rejects(f.billing.recalculate('r', {}, 'finance'), /缺少箱号/);
  assert.equal(f.saved.length, 0);
  const result = await f.billing.recalculate('r', { boxes: [{ boxId: 'box', finalChargeableWeightKg: '28' }] }, 'finance');
  assert.deepEqual(result.quote.calculatedChargeableWeightsKg, ['28.000']);
});


test('对账基础运费仅用账单收费重进位，原下单尺寸及实重更高也不改账单计价重量', async () => {
  const f = fixture(); f.serviceConfig.volumetricDivisor = new Prisma.Decimal('2500');
  f.order.boxes[0].weightKg = new Prisma.Decimal('50'); f.order.supplierActualWeightKg = new Prisma.Decimal('50');
  f.order.boxes[0].finalChargeableWeightKg = new Prisma.Decimal('99');
  const result = await f.billing.recalculate('r', {}, 'finance');
  assert.deepEqual(result.quote.calculatedChargeableWeightsKg, ['26.500']);
  assert.equal(result.quote.weightCalculation.basis, 'SUPPLIER_BILL');
  assert.equal(result.quote.supplierBaseFreight, '53.00'); assert.equal(result.quote.customerBaseFreight, '54.00');
  await assert.rejects(f.billing.recalculate('r', { boxes: [{ boxId: 'box', finalChargeableWeightKg: '99' }] }, 'finance'), /已有账单收费重/);
});
