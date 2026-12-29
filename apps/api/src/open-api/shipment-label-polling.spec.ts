import assert from 'node:assert/strict';
import test from 'node:test';
import { ShipmentDispatchQueueService } from './shipment-dispatch-queue.service';
import { OrdersService } from '../orders/orders.service';
import { NextslsRequestError } from '../connectors/nextsls-dpd.connector';

test('a rejected label query fails the order and preserves the supplier reason without rebooking or requerying', async () => {
  const job: any = { status: 'PENDING', stage: 'LABEL_WAIT', claimedAt: new Date(0), startedAt: new Date() };
  const scheduled: any[] = [];
  const order: any = { shipmentStatus: 'GENERATING' };
  const db: any = { order: { findUnique: async () => order, updateMany: async ({ data }: any) => { Object.assign(order, data); return { count: 1 }; } }, shipmentDispatchJob: { findUnique: async () => job, updateMany: async ({ where, data }: any) => { if (job.status !== where.status) return { count: 0 }; Object.assign(job, data); return { count: 1 }; }, update: async ({ data }: any) => Object.assign(job, data) } };
  let creates = 0;
  const queue = new ShipmentDispatchQueueService({ get: () => undefined } as any, db, { create: async () => { creates++; }, pollLabels: async () => { throw new NextslsRequestError('Create Label Login Fail.', 200, { status: 0, info: 'Create Label Login Fail.' }); } } as any);
  (queue as any).queue = { add: async (...args: any[]) => { scheduled.push(args); } };
  await (queue as any).process('order1');
  assert.equal(creates, 0);
  assert.equal(order.shipmentStatus, 'FAILED');
  assert.equal(job.status, 'FAILED');
  assert.equal(job.stage, 'FAILED');
  assert.equal(job.reasonCode, 'SUPPLIER_REJECTED');
  assert.match(job.errorMessage, /Create Label Login Fail/);
  assert.match(job.publicMessage, /Create Label Login Fail/);
  assert.equal(scheduled.length, 0);
});

test('healthy polling is not mistaken for an unclaimed job, and label query errors are visible to admins', () => {
  const service: OrdersService = Object.create(OrdersService.prototype);
  const order: any = { shipmentStatus: 'GENERATING', labels: [], dispatchJob: { status: 'PENDING', stage: 'LABEL_WAIT', reasonCode: 'LABEL_PENDING', queuedAt: new Date(Date.now() - 20 * 60_000), startedAt: new Date(Date.now() - 20 * 60_000), updatedAt: new Date() } };
  assert.equal(service.dispatchSummary(order, true).status, 'PENDING');
  Object.assign(order.dispatchJob, { reasonCode: 'LABEL_QUERY_FAILED', errorMessage: 'Create Label Login Fail.' });
  const admin = service.dispatchSummary(order, true);
  assert.equal(admin.status, 'STALLED');
  assert.equal(admin.reasonCode, 'LABEL_QUERY_FAILED');
  assert.equal(admin.technicalDetail, 'Create Label Login Fail.');
  assert.equal('technicalDetail' in service.dispatchSummary(order, false), false);
});

test('a network or unrecognized label error uses UNKNOWN as the fallback and never retries creation', async () => {
  const order: any = { shipmentStatus: 'GENERATING' };
  const job: any = { status: 'PENDING', stage: 'LABEL_WAIT', claimedAt: new Date(0), startedAt: new Date() };
  const db: any = { order: { findUnique: async () => order, updateMany: async ({ data }: any) => { Object.assign(order, data); return { count: 1 }; } }, shipmentDispatchJob: { findUnique: async () => job, updateMany: async ({ data }: any) => { Object.assign(job, data); return { count: 1 }; }, update: async ({ data }: any) => Object.assign(job, data) } };
  const queue = new ShipmentDispatchQueueService({ get: () => undefined } as any, db, { pollLabels: async () => { throw new NextslsRequestError('socket timeout'); } } as any);
  await (queue as any).process('order1');
  assert.equal(order.shipmentStatus, 'UNKNOWN');
  assert.equal(job.status, 'UNKNOWN');
  assert.match(job.publicMessage, /未知错误/);
});
