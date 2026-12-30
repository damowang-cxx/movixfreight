import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NextslsDpdShipmentService } from './nextsls-dpd-shipment.service';
import { NextslsRequestError } from '../connectors/nextsls-dpd.connector';

const passthroughLabels: any = { sanitize: async (content: Uint8Array) => Buffer.from(content) };

test('new supplier waits for final labels, then binds out-of-order parcel replies to original boxes', async () => {
  const profile: any = { token: 'dummy', shipper: {} };
  const labels: any[] = []; const boxTracking: any[] = []; const updates: any[] = [];
  const order: any = { id: 'order1', orderNo: 'ORD-1', shipmentStatus: 'GENERATING', recipientCountryCode: 'GB', supplierRouteSnapshot: { driverCode: 'NEXTSLS_DPD_UK', supplierId: 'supplier1', supplierCode: 'NEXTSLS1', environment: 'PRODUCTION', accountFingerprint: 'fingerprint', supplierAccepted: true, packageOrder: ['BOX-1', 'BOX-2'], carrierServiceType: '002' }, service: { enabled: true, supplier: { id: 'supplier1', code: 'NEXTSLS1', environment: 'PRODUCTION', driverCode: 'NEXTSLS_DPD_UK', enabled: true } }, boxes: [{ id: 'box1', boxNo: 'BOX-1', items: [] }, { id: 'box2', boxNo: 'BOX-2', items: [] }] };
  let response: any = { status: 1, data: { shipment: { relabel: 1, parcels: [{ ext_number: 'BOX-1', label_url: 'https://dfscom.nextsls.com/system.pdf' }] } } };
  const prisma: any = { order: { findUnique: async () => order }, connectorCallLog: { create: async () => ({}) }, $transaction: async (callback: any) => callback({ order: { updateMany: async ({ data }: any) => { updates.push(data); return { count: 1 }; } }, orderBox: { update: async ({ where, data }: any) => { boxTracking.push([where.id, data.carrierTrackingNumber]); } }, shipmentLabel: { upsert: async ({ create }: any) => { labels.push(create); } }, connectorCallLog: { create: async () => ({}) } }) };
  const connector: any = { post: async () => ({ status: 200, body: response }), label: async () => Buffer.from('%PDF-test') };
  let processed = 0;
  const processor: any = { sanitize: async () => { processed++; return Buffer.from('%PDF-sanitized'); } };
  const service = new NextslsDpdShipmentService(prisma, { connection: () => profile, accountFingerprint: () => 'fingerprint' } as any, connector, {} as any, processor);
  assert.equal((await service.pollLabels('order1')).pendingLabels, true);
  assert.equal(labels.length, 0);
  assert.equal(processed, 0);
  response = { status: 1, data: { shipment: { relabel: 0, tracking_number: 'DPD-MASTER', parcels: [
    { ext_number: 'BOX-2', tracking_number: 'DPD-2', label_url: 'https://dfscom.nextsls.com/2.pdf' },
    { ext_number: 'BOX-1', tracking_number: 'DPD-1', label_url: 'https://dfscom.nextsls.com/1.pdf' },
  ] } } };
  assert.equal((await service.pollLabels('order1')).labelCount, 2);
  assert.deepEqual(boxTracking, [['box1', 'DPD-1'], ['box2', 'DPD-2']]);
  assert.deepEqual(labels.map(label => label.trackingNumber), ['DPD-1', 'DPD-2']);
  assert.equal(processed, 2);
  assert.ok(labels.every(label => Buffer.from(label.content).toString() === '%PDF-sanitized'));
  assert.equal(updates[0].carrierTrackingNumber, 'DPD-MASTER');
  order.supplierRouteSnapshot.supplierBoxReferences = [{ boxNo: 'BOX-1', reference: 'P0001' }, { boxNo: 'BOX-2', reference: 'P0002' }];
  response.data.shipment.parcels[0].ext_number = 'P0002';
  response.data.shipment.parcels[1].ext_number = 'P0001';
  assert.equal((await service.pollLabels('order1')).labelCount, 2);
  assert.deepEqual(boxTracking.slice(2), [['box1', 'DPD-1'], ['box2', 'DPD-2']]);
});

test('pausing during a Nextsls label download preserves UNKNOWN and logs the late response without saving labels', async () => {
  const order: any = { id: 'order1', orderNo: 'ORD-1', shipmentStatus: 'GENERATING', supplierRouteSnapshot: { supplierAccepted: true, supplierShipmentId: 'S-1', packageOrder: ['BOX-1'] }, boxes: [{ id: 'box1', boxNo: 'BOX-1' }] };
  const logs: any[] = []; let labels = 0;
  const db: any = {
    order: { updateMany: async ({ where, data }: any) => { if (order.shipmentStatus !== where.shipmentStatus) return { count: 0 }; Object.assign(order, data); return { count: 1 }; } },
    shipmentLabel: { upsert: async () => { labels++; } },
    connectorCallLog: { create: async ({ data }: any) => { logs.push(data); } },
    $transaction: async (fn: any) => fn(db),
  };
  const connector: any = {
    post: async () => ({ status: 200, body: { status: 1, data: { shipment: { shipment_id: 'S-1', relabel: 0, parcels: [{ ext_number: 'BOX-1', tracking_number: 'DPD-1', label_url: 'https://mw.nextsls.com/label.pdf' }] } } } }),
    label: async () => { order.shipmentStatus = 'UNKNOWN'; return Buffer.from('%PDF-test'); },
  };
  const service = new NextslsDpdShipmentService(db, {} as any, connector, {} as any, passthroughLabels);
  (service as any).load = async () => ({ order, profile: {} });
  await assert.rejects(() => service.pollLabels('order1'), /订单面单状态已改变/);
  assert.equal(order.shipmentStatus, 'UNKNOWN');
  assert.equal(labels, 0);
  assert.equal(logs[0].responsePayload.data.shipment.parcels[0].tracking_number, 'DPD-1');
});

test('uncertain creation queries the original short reference once and reuses its receipt without rebooking', async () => {
  const order: any = { id: 'order1', orderNo: 'ORD-123456789ABC', shipmentStatus: 'SUBMITTED', recipientCountryCode: 'GB', supplierRouteSnapshot: { supplierReference: 'ORD-123456789ABC', carrierServiceType: '001', packageOrder: ['BOX-1'] }, service: { enabled: true, supplier: { enabled: true } }, boxes: [{ boxNo: 'BOX-1', weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10, items: [{ chineseName: '书', englishName: 'book' }] }] };
  const calls: string[] = [];
  const prisma: any = { order: { update: async ({ data }: any) => Object.assign(order, data), updateMany: async ({ data }: any) => { Object.assign(order, data); return { count: 1 }; } }, connectorCallLog: { create: async () => ({}) } };
  const connector: any = { post: async (_profile: any, path: string, payload: any) => {
    calls.push(path);
    if (path === 'create') throw new NextslsRequestError('socket timeout');
    if (path === 'get_info') { assert.equal(payload.shipment.client_reference, order.orderNo); return { status: 200, body: { status: 1, data: { shipment: { shipment_id: 'S-1', status: 'ready' } } } }; }
    assert.equal(payload.shipment.shipment_id, 'S-1');
    return { status: 200, body: { status: 1, data: { shipment: { shipment_id: 'S-1', relabel: 1, parcels: [] } } } };
  } };
  const service = new NextslsDpdShipmentService(prisma, {} as any, connector, {} as any, passthroughLabels);
  (service as any).load = async () => ({ order, profile: { shipper: {} } });
  assert.equal((await service.create(order.id)).pendingLabels, true);
  assert.deepEqual(calls, ['create', 'get_info', 'get_labels']);
  assert.equal(order.supplierRouteSnapshot.supplierShipmentId, 'S-1');
  assert.equal(order.shipmentStatus, 'GENERATING');
});

test('an accepted shipment that later fails label validation keeps its receipt and fails without creating again', async () => {
  const logs: any[] = [];
  const order: any = { id: 'order1', orderNo: 'ORD-1', shipmentStatus: 'SUBMITTED', recipientCountryCode: 'GB', supplierRouteSnapshot: { carrierServiceType: '001', packageOrder: ['BOX-1'] }, service: { enabled: true, supplier: { enabled: true } }, boxes: [{ boxNo: 'BOX-1', weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10, items: [{ chineseName: '书', englishName: 'book' }] }] };
  const paths: string[] = [];
  const prisma: any = { order: { update: async ({ data }: any) => Object.assign(order, data), updateMany: async ({ data }: any) => { order.shipmentStatus = data.shipmentStatus; return { count: 1 }; } }, connectorCallLog: { create: async ({ data }: any) => { logs.push(data); } } };
  const failure = new NextslsRequestError('新智慧 get_labels 拒绝：| Create Label Login Fail.', 200, { status: 0, info: '| Create Label Login Fail.' });
  const connector: any = { post: async (_profile: any, path: string) => { paths.push(path); if (path === 'create') return { status: 200, body: { status: 1, data: { shipment: { shipment_id: 'S-1' } } } }; throw failure; } };
  const service = new NextslsDpdShipmentService(prisma, {} as any, connector, {} as any, passthroughLabels);
  (service as any).load = async () => ({ order, profile: { shipper: { name: 'Warehouse' } } });
  await assert.rejects(() => service.create('order1'), /Create Label Login Fail/);
  assert.equal(order.shipmentStatus, 'FAILED');
  assert.equal(order.supplierRouteSnapshot.supplierShipmentId, 'S-1');
  assert.equal(order.supplierRouteSnapshot.supplierAccepted, true);
  await assert.rejects(() => service.create('order1'), /不可重复创建/);
  assert.deepEqual(paths, ['create', 'get_labels']);
  assert.equal(logs.filter(log => log.operation === 'CREATE_SHIPMENT').length, 1);
  const failures = logs.filter(log => log.operation === 'QUERY_SHIPMENT');
  assert.equal(failures.length, 1);
  assert.ok(failures.every(log => log.status === 'FAILED' && log.httpStatus === 200 && log.responsePayload.status === 0));
});

for (const supplierStatus of ['ready', 'cancelled']) test(`label-failed but accepted orders check upstream ${supplierStatus} before cancellation/refund`, async () => {
  const order: any = { id: 'order1', orderNo: 'ORD-OLD', shipmentStatus: 'FAILED', supplierRouteSnapshot: { supplierAccepted: true, supplierShipmentId: 'S-1' } };
  const calls: string[] = []; let refunded = 0;
  const db: any = { order: { updateMany: async ({ data }: any) => { Object.assign(order, data); return { count: 1 }; } }, shipmentDispatchJob: { updateMany: async () => ({ count: 1 }) }, connectorCallLog: { create: async () => ({}) }, $transaction: async (callback: any) => callback(db) };
  const connector: any = { post: async (_profile: any, path: string, body: any) => { calls.push(path); assert.equal(body.shipment.shipment_id, 'S-1'); return { status: 200, body: { status: 1, data: { shipment: { shipment_id: 'S-1', status: path === 'get_info' ? supplierStatus : 'cancelled' } } } }; } };
  const service = new NextslsDpdShipmentService(db, {} as any, connector, { assertRefundable: () => {}, complete: async () => { refunded++; } } as any, passthroughLabels);
  (service as any).load = async () => ({ order, profile: {} });
  await service.cancel('order1');
  assert.equal(refunded, 1);
  assert.deepEqual(calls, supplierStatus === 'cancelled' ? ['get_info'] : ['get_info', 'void']);
});

test('a PDF processing failure on a later parcel publishes no labels and preserves the accepted receipt without rebooking', async () => {
  const order: any = { id: 'order1', orderNo: 'ORD-1', shipmentStatus: 'GENERATING', service: { enabled: true, supplier: { enabled: true } }, supplierRouteSnapshot: { supplierAccepted: true, supplierShipmentId: 'S-1', packageOrder: ['BOX-1', 'BOX-2'] }, boxes: [{ id: 'box1', boxNo: 'BOX-1' }, { id: 'box2', boxNo: 'BOX-2' }] };
  const paths: string[] = []; const logs: any[] = []; let transactions = 0; let processed = 0;
  const db: any = {
    order: { updateMany: async ({ where, data }: any) => { if (order.shipmentStatus !== where.shipmentStatus) return { count: 0 }; Object.assign(order, data); return { count: 1 }; } },
    connectorCallLog: { create: async ({ data }: any) => { logs.push(data); } },
    $transaction: async () => { transactions++; throw new Error('Must not save a partial set of labels'); },
  };
  const connector: any = {
    post: async (_profile: any, path: string) => { paths.push(path); return { status: 200, body: { status: 1, data: { shipment: { shipment_id: 'S-1', relabel: 0, parcels: ['BOX-1', 'BOX-2'].map((no, index) => ({ ext_number: no, tracking_number: `DPD-${index}`, label_url: `https://mw.nextsls.com/${index}.pdf` })) } } } }; },
    label: async () => Buffer.from('%PDF-original'),
  };
  const processor: any = { sanitize: async () => { if (++processed === 2) throw new NextslsRequestError('新智慧 DPD 面单电话处理失败，原件未发布', null, null, 'LOCAL'); return Buffer.from('%PDF-sanitized'); } };
  const service = new NextslsDpdShipmentService(db, {} as any, connector, {} as any, processor);
  (service as any).load = async () => ({ order, profile: {} });
  await assert.rejects(() => service.pollLabels(order.id), /原件未发布/);
  assert.equal(transactions, 0);
  assert.equal(order.shipmentStatus, 'FAILED');
  assert.equal(order.supplierRouteSnapshot.supplierShipmentId, 'S-1');
  assert.equal(order.supplierRouteSnapshot.supplierAccepted, true);
  assert.equal(logs[0].status, 'FAILED');
  await assert.rejects(() => service.create(order.id), /不可重复创建/);
  assert.deepEqual(paths, ['get_labels']);
});
