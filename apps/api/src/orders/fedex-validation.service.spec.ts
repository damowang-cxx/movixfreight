import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { ShipmentStatus } from '@prisma/client';
import { FedexValidationService } from './fedex-validation.service';

function fixture(boxCount: number) {
  const calls: string[] = [];
  const order: any = {
    id: 'order-1', shipmentStatus: ShipmentStatus.SUBMITTED, supplierRouteSnapshot: null,
    service: { supplier: { id: 'supplier-1', code: 'fedex-1', driverCode: 'FEDEX_RELAY', enabled: true, environment: 'PRODUCTION' } },
    boxes: Array.from({ length: boxCount }, () => ({})),
  };
  const payload = { requestedShipment: { totalPackageCount: boxCount } };
  const prisma: any = {
    order: {
      findUnique: async () => order,
      updateMany: async ({ where, data }: any) => { if (where.shipmentStatus && order.shipmentStatus !== where.shipmentStatus) return { count: 0 }; calls.push('claim'); Object.assign(order, data); return { count: 1 }; },
      update: async ({ data }: any) => { calls.push('saved'); Object.assign(order, data); },
    },
    connectorCallLog: { create: async ({ data }: any) => { calls.push(`log:${data.operation}`); } },
    shipmentLabel: { createMany: async () => { calls.push('labels'); } },
    shipmentDispatchJob: { updateMany: async () => { calls.push('dispatch'); } },
    $transaction: async (action: (tx: any) => Promise<void>) => action(prisma),
  };
  const mapper: any = { buildShipment: async () => payload };
  const connector: any = {
    getAccessToken: async () => ({ accessToken: 'test-token' }),
    validate: async () => { calls.push('validate'); return {}; },
    createShipment: async () => { calls.push('create'); return { output: { transactionShipments: [] } }; },
    cancelShipment: async () => { calls.push('carrierCancel'); return { cancelledShipment: true }; },
    extractLabels: () => ({ masterTrackingNumber: 'tracking-1', labels: Array.from({ length: boxCount }, (_, index) => ({ trackingNumber: `tracking-${index + 1}`, contentType: 'application/pdf', encodedLabel: 'JVBERg==' })) }),
  };
  const config: any = { status: () => ({ configured: true, environment: 'PRODUCTION' }), assertReady: () => undefined };
  const refunds: any = { assertRefundable: () => undefined, complete: async () => { calls.push('refund'); order.shipmentStatus = ShipmentStatus.CANCELLED; order.feeStatus = 'REFUNDED'; } };
  return { service: new FedexValidationService(prisma, mapper, connector, config, refunds), calls, order, connector };
}

test('FedEx 多箱订单跳过单箱专用预校验并创建整票面单', async () => {
  const { service, calls } = fixture(8);
  const stages: string[] = [];
  const result = await service.create('order-1', async (stage) => { stages.push(stage); });
  assert.deepEqual(stages, ['CREATING']);
  assert.equal(result.labelCount, 8);
  assert.equal(calls.includes('validate'), false);
  assert.equal(calls.filter((call) => call === 'create').length, 1);
  assert.equal(calls.includes('labels'), true);
});

test('FedEx 单箱订单仍先预校验再创建面单', async () => {
  const { service, calls } = fixture(1);
  const stages: string[] = [];
  await service.create('order-1', async (stage) => { stages.push(stage); });
  assert.deepEqual(stages, ['VALIDATING', 'CREATING']);
  assert.ok(calls.indexOf('validate') < calls.indexOf('create'));
});
test('FedEx 处理中暂停后，迟到响应及失败回写均不能覆盖 UNKNOWN', async () => {
  const { service, calls, order, connector } = fixture(2);
  const create = connector.createShipment;
  connector.createShipment = async () => { const result = await create(); order.shipmentStatus = ShipmentStatus.UNKNOWN; return result; };
  await assert.rejects(() => service.create('order-1'), /已暂停或状态已改变/);
  assert.equal(order.shipmentStatus, ShipmentStatus.UNKNOWN);
  assert.equal(calls.includes('labels'), false);
});

test('FedEx 手动预校验多箱订单时给出明确限制提示', async () => {
  const { service, calls } = fixture(8);
  await assert.rejects(() => service.validate('order-1'), BadRequestException);
  assert.equal(calls.includes('validate'), false);
});

test('FedEx 未出单的订单由管理员取消后立即退款，重复取消被拒绝', async () => {
  const { service, calls, order } = fixture(8);
  const result = await service.cancel('order-1', 'admin-1');
  assert.equal(result.refunded, true);
  assert.equal(order.shipmentStatus, ShipmentStatus.CANCELLED);
  assert.equal(order.feeStatus, 'REFUNDED');
  assert.equal(calls.filter((call) => call === 'refund').length, 1);
  assert.equal(calls.includes('carrierCancel'), false);
  await assert.rejects(() => service.cancel('order-1'));
  assert.equal(calls.filter((call) => call === 'refund').length, 1);
});

test('FedEx 已出单的订单只在供应商明确确认取消后退款', async () => {
  const { service, calls, order, connector } = fixture(1);
  order.shipmentStatus = ShipmentStatus.GENERATED;
  order.carrierTrackingNumber = 'tracking-1';
  connector.cancelShipment = async () => { calls.push('carrierCancel'); return {}; };
  await assert.rejects(() => service.cancel('order-1', 'admin-1'));
  assert.equal(calls.includes('refund'), false);
});
