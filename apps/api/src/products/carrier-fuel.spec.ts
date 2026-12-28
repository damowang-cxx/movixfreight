import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { ProductsAdminController } from './products-admin.controller';
import { ProductsService } from './products.service';

function fixture() {
  const rows: any[] = [];
  const table = {
    findFirst: async ({ where }: any) => rows.find(row => row.carrierId === where.carrierId && (!where.id || (typeof where.id === 'string' ? row.id === where.id : row.id !== where.id.not)) && (!where.effectiveFrom || row.effectiveFrom <= where.effectiveFrom.lte) && (!where.effectiveTo || row.effectiveTo >= where.effectiveTo.gte)),
    create: async ({ data }: any) => { const row = { id: `fuel-${rows.length + 1}`, ...data }; rows.push(row); return row; },
    update: async ({ where, data }: any) => Object.assign(rows.find(row => row.id === where.id), data),
    delete: async ({ where }: any) => rows.splice(rows.findIndex(row => row.id === where.id), 1),
  };
  const prisma = { carrierChannel: { findUnique: async ({ where }: any) => where.id === 'fedex' ? { id: 'fedex', suppliers: [], fuelSurcharges: [...rows].sort((a, b) => +b.effectiveFrom - +a.effectiveFrom) } : null }, carrierFuelSurcharge: table, $transaction: async (run: any, options: any) => { assert.equal(options.isolationLevel, 'Serializable'); return run({ carrierFuelSurcharge: table }); } };
  return { service: new ProductsService(prisma as any, {} as any, {} as any), rows };
}

test('同渠道保留多周费率，可编辑指定周且不覆盖历史；相邻周允许，重叠和无效日期拒绝', async () => {
  const { service, rows } = fixture();
  await service.createCarrierFuelSurcharge('fedex', { percent: '25', effectiveFrom: '2026-11-01', effectiveTo: '2026-11-30' });
  const first = await service.createCarrierFuelSurcharge('fedex', { percent: '26', effectiveFrom: '2026-12-01', effectiveTo: '2026-12-06' });
  await service.createCarrierFuelSurcharge('fedex', { percent: '27', effectiveFrom: '2026-12-07', effectiveTo: '2026-12-13' });
  assert.equal((await service.carrierFuelSurcharges('fedex')).length, 3);
  await service.updateCarrierFuelSurcharge('fedex', first.id, { percent: '26.5', effectiveFrom: '2026-12-01', effectiveTo: '2026-12-06' });
  assert.equal(rows[0].percent, '25'); assert.equal(rows[1].percent, '26.5'); assert.equal(rows.length, 3);
  assert.equal(rows[1].effectiveFrom.toISOString(), '2026-12-01T00:00:00.000Z'); assert.equal(rows[1].effectiveTo.toISOString(), '2026-12-06T23:59:59.999Z');
  await assert.rejects(service.createCarrierFuelSurcharge('fedex', { percent: '20', effectiveFrom: '2026-12-06', effectiveTo: '2026-12-07' }), /重叠/);
  await assert.rejects(service.updateCarrierFuelSurcharge('fedex', first.id, { percent: '20', effectiveFrom: '2026-12-07', effectiveTo: '2026-12-08' }), /重叠/);
  for (const day of ['2026-02-30', '2026-13-01', 'bad']) await assert.rejects(service.createCarrierFuelSurcharge('fedex', { percent: '20', effectiveFrom: day, effectiveTo: day }), /日期无效/);
});

test('真实 HTTP 路由支持 GET/POST/PATCH 多周燃油费，GET 不再 404', async () => {
  const { service } = fixture();
  // tsx does not emit constructor metadata; production tsc does.
  Reflect.defineMetadata('design:paramtypes', [ProductsService], ProductsAdminController);
  const module = await Test.createTestingModule({ controllers: [ProductsAdminController], providers: [{ provide: ProductsService, useValue: service }] }).compile();
  const app = module.createNestApplication(); app.useLogger(false); app.setGlobalPrefix('api'); app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
  await app.listen(0, '127.0.0.1');
  try {
    const url = `${await app.getUrl()}/api/admin/v1/products/carriers/fedex/fuel-surcharges`;
    assert.equal((await fetch(url)).status, 200);
    const post = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ percent: '26', effectiveFrom: '2026-12-01', effectiveTo: '2026-12-06' }) }); assert.equal(post.status, 201);
    const item = await post.json() as any;
    const patch = await fetch(`${url}/${item.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ percent: '28', effectiveFrom: '2026-12-01', effectiveTo: '2026-12-06' }) }); assert.equal(patch.status, 200);
    const list = await (await fetch(url)).json() as any[]; assert.equal(list.length, 1); assert.equal(list[0].percent, '28');
  } finally { await app.close(); }
});
