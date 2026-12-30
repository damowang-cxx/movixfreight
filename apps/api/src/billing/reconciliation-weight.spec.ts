import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BillingService } from './billing.service';
import { reconciliationChargeableWeight } from './reconciliation-weight';

test('收费重采用实际计价重量汇总，包含逐箱进位，缺失或无效报价不冒充预估重量', () => {
  assert.equal(reconciliationChargeableWeight({ calculatedChargeableWeightsKg: ['27.000'] }), '27.000');
  assert.equal(reconciliationChargeableWeight({ calculatedChargeableWeightsKg: ['13.500', '14.000'] }), '27.500');
  for (const quote of [null, {}, { calculatedChargeableWeightsKg: [] }, { calculatedChargeableWeightsKg: ['NaN'] }, { calculatedChargeableWeightsKg: ['0'] }]) assert.equal(reconciliationChargeableWeight(quote), null);
});

test('详情和列表统一返回重算 27kg，保留原预估13.75与账单26.2；失败时不回退旧值', async () => {
  const d = (v: string) => new Prisma.Decimal(v);
  const quote = { currency: 'EUR', supplierBaseFreight: '8.99', fuelFee: '3.25', calculatedChargeableWeightsKg: ['27.000'] };
  const row: any = { id: 'order', createdAt: new Date(), prechargedAmount: d('12.24'), estimatedChargeableKg: d('13.75'), finalChargeableWeightKg: d('26.2'),
    reconciliation: { id: 'r', status: 'PENDING_FINANCE_CONFIRMATION', sourceLine: { currency: 'EUR', rawData: { source: 'fedex-xlsx', fees: [{ label: 'Transportkosten', amount: '8.99' }, { label: 'Brandstoftoeslag', amount: '3.07' }] } },
      recalculations: [{ quoteSnapshot: { ...quote, calculatedChargeableWeightsKg: ['13.750'] } }] } };
  const service = new BillingService({ order: { findFirst: async () => row, findMany: async () => [row] } } as any, {} as any, {} as any);
  (service as any).quoteReviewOrder = async () => ({ quote });
  const detail = await service.getReconciliationOrder('order');
  const [list] = await service.listReconciliationOrders();
  assert.equal(detail.systemChargeableWeightKg, '27.000'); assert.equal(list.systemChargeableWeightKg, '27.000');
  assert.deepEqual(detail.cost.components?.find(item => item.key === 'FUEL'), { key: 'FUEL', label: '燃油费', system: '3.25', supplier: '3.07', difference: null });
  assert.equal(list.baseCostAnomaly, false);
  assert.equal(detail.order.estimatedChargeableKg.toString(), '13.75'); assert.equal(detail.order.finalChargeableWeightKg!.toString(), '26.2');
  row.reconciliation.status = 'CONFIRMED';
  assert.equal((await service.getReconciliationOrder('order')).systemChargeableWeightKg, '13.750');
  row.reconciliation.status = 'PENDING_FINANCE_CONFIRMATION';
  (service as any).quoteReviewOrder = async () => { throw new BadRequestException('缺少成本配置'); };
  assert.equal((await service.getReconciliationOrder('order')).systemChargeableWeightKg, null);
  assert.equal((await service.listReconciliationOrders())[0].systemChargeableWeightKg, null);
});
