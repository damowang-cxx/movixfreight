import assert from 'node:assert/strict';
import test from 'node:test';
import { OrdersService } from './orders.service';
import { orderLiveSnapshot } from './orders-live';
import { CustomerOrdersController } from './customer-orders.controller';

test('live metadata discovers new orders and updates labels even when only child records changed', async () => {
  const rows: any[] = [{ id: 'order1', orderNo: 'ORD-1', shipmentStatus: 'GENERATING', labels: [], service: { supplier: { driverCode: 'NEXTSLS_DPD_UK' } }, dispatchJob: { status: 'PENDING', stage: 'LABEL_WAIT', updatedAt: new Date() } }];
  let selected: any;
  const orders = new OrdersService({ order: { findMany: async (query: any) => { selected = query.select; return rows; } } } as any, {} as any, {} as any, {} as any);
  const first = await orders.liveForAdmin();
  assert.equal(first.unchanged, false);
  assert.equal((await orders.liveForAdmin(first.revision)).unchanged, true);
  rows[0].dispatchJob.reasonCode = 'LABEL_QUERY_FAILED';
  rows[0].dispatchJob.errorMessage = 'provider reason';
  const error = await orders.liveForAdmin(first.revision);
  assert.equal(error.unchanged, false);
  rows[0].shipmentStatus = 'GENERATED'; rows[0].carrierTrackingNumber = 'DPD-1';
  rows[0].labels = [{ id: 'label1', trackingNumber: 'DPD-1', contentType: 'application/pdf' }];
  rows.push({ ...rows[0], id: 'new-order', orderNo: 'ORD-NEW' });
  const complete = await orders.liveForAdmin(error.revision);
  assert.equal(complete.unchanged, false);
  assert.equal((complete as any).items.length, 2);
  assert.equal((complete as any).items[0].labels[0].id, 'label1');
  assert.equal((complete as any).items[0].carrierTrackingNumber, 'DPD-1');
  assert.equal('content' in selected.labels.select, false);
  for (const key of ['supplierRouteSnapshot', 'connectorCalls', 'supplierFinalCost', 'boxes']) assert.equal(key in selected, false);
});

test('unchanged snapshots omit rows; revision reflects label metadata instead of only Order.updatedAt', () => {
  const first = orderLiveSnapshot([{ id: '1', updatedAt: 'same', labels: [] }]);
  assert.deepEqual(orderLiveSnapshot([{ id: '1', updatedAt: 'same', labels: [] }], first.revision), { revision: first.revision, unchanged: true });
  assert.equal(orderLiveSnapshot([{ id: '1', updatedAt: 'same', labels: [{ id: 'label' }] }], first.revision).unchanged, false);
});

test('customer synchronization uses the logged-in customer and exposes no connector, supplier cost or binary files', async () => {
  let where: any;
  const row: any = { id: 'order1', orderNo: 'ORD-1', labels: [{ id: 'label1', content: 'private-binary', box: null }], service: { code: 'PUBLIC', name: 'DPD', supplier: { driverCode: 'NEXTSLS_DPD_UK' } }, shipmentStatus: 'GENERATING', dispatchJob: { status: 'PENDING', errorMessage: 'private-error' }, supplierFinalCost: 'private-cost', supplierRouteSnapshot: { token: 'private-token' } };
  const service = new OrdersService({ order: { findMany: async (query: any) => { where = query.where; return [row]; } } } as any, {} as any, {} as any, {} as any);
  const controller = new CustomerOrdersController(service, {} as any, {} as any);
  const result = await controller.live({ sub: 'customer1' } as any, '');
  assert.deepEqual(where, { customerId: 'customer1' });
  assert.equal(JSON.stringify(result).includes('private-'), false);
});
