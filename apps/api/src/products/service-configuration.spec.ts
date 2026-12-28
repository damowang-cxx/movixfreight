import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ProductsService } from './products.service';

test('已有服务更新取大计费配置，验证参数并保留原服务关联', async () => {
  const supplier = { id: 'supplier-1', driverCode: 'FEDEX_RELAY', businessConfig: { allowedServiceModes: ['SINGLE_ONLY', 'MULTI_PIECE'] } };
  let stored: any = {
    id: 'service-1', code: 'FEDEX', name: 'FedEx', supplierId: supplier.id, supplier,
    currency: 'EUR', billingMethod: 'WEIGHT', measurementMethod: 'PER_SHIPMENT',
    volumetricDivisor: null, maxActualWeightKg: '70.000', chargeableWeightScale: 3,
    allowsMultiPiece: true, minPieces: 1, enabled: true, remoteFeeEnabled: true,
    remoteFeeAmount: '5.00', remoteAreaTemplateId: 'remote-1',
  };
  let updates = 0;
  const tx: any = {
    service: {
      findUnique: async ({ where }: any) => where.id === stored.id ? stored : null,
      update: async ({ data }: any) => { updates++; stored = { ...stored, ...data }; return stored; },
    },
    supplierCostVersion: { count: async () => 1 },
    serviceProfitVersion: { count: async () => 1 },
  };
  const prisma: any = { $transaction: async (callback: any) => callback(tx) };
  const products = new ProductsService(prisma, {} as any, {} as any);
  const result = await products.updateService('service-1', { billingMethod: 'MAX_ACTUAL_OR_VOLUMETRIC', volumetricDivisor: '5000', maxActualWeightKg: null });
  assert.equal(result.id, 'service-1');
  assert.equal(result.supplierId, supplier.id);
  assert.equal(result.billingMethod, 'MAX_ACTUAL_OR_VOLUMETRIC');
  assert.equal(result.volumetricDivisor, '5000');
  assert.equal(result.maxActualWeightKg, null);
  assert.equal(result.remoteFeeAmount, '5.00');
  assert.equal(result.remoteAreaTemplateId, 'remote-1');
  assert.equal(result.enabled, true);
  for (const input of [
    { volumetricDivisor: '0' }, { volumetricDivisor: null }, { chargeableWeightScale: 4 },
    { minPieces: 0 }, { code: ' ' },
  ]) {
    await assert.rejects(() => products.updateService('service-1', input as any));
  }
  assert.equal(updates, 1);
  await assert.rejects(() => products.updateService('service-1', { currency: 'GBP' }), /币种/);
  await assert.rejects(() => products.updateService('missing', { name: '名称' }), /服务不存在/);
  await products.updateService('service-1', { volumetricDivisor: '6000' });
  assert.equal(stored.billingMethod, 'MAX_ACTUAL_OR_VOLUMETRIC');
  await products.updateService('service-1', { billingMethod: 'WEIGHT', volumetricDivisor: null });
  assert.equal(stored.volumetricDivisor, null);
});
