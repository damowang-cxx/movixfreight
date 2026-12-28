import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NextslsDpdShipmentService } from './nextsls-dpd-shipment.service';

test('new supplier waits for final labels, then binds out-of-order parcel replies to original boxes', async () => {
  const profile: any = { token: 'dummy', shipper: {} };
  const labels: any[] = []; const boxTracking: any[] = []; const updates: any[] = [];
  const order: any = { id: 'order1', orderNo: 'ORD-1', shipmentStatus: 'GENERATING', recipientCountryCode: 'GB', supplierRouteSnapshot: { driverCode: 'NEXTSLS_DPD_UK', supplierId: 'supplier1', supplierCode: 'NEXTSLS1', environment: 'PRODUCTION', accountFingerprint: 'fingerprint', packageOrder: ['BOX-1', 'BOX-2'], carrierServiceType: '002' }, service: { enabled: true, supplier: { id: 'supplier1', code: 'NEXTSLS1', environment: 'PRODUCTION', driverCode: 'NEXTSLS_DPD_UK', enabled: true } }, boxes: [{ id: 'box1', boxNo: 'BOX-1', items: [] }, { id: 'box2', boxNo: 'BOX-2', items: [] }] };
  let response: any = { status: 1, data: { shipment: { relabel: 1, parcels: [{ ext_number: 'BOX-1', label_url: 'https://dfscom.nextsls.com/system.pdf' }] } } };
  const prisma: any = { order: { findUnique: async () => order }, connectorCallLog: { create: async () => ({}) }, $transaction: async (callback: any) => callback({ order: { updateMany: async ({ data }: any) => { updates.push(data); return { count: 1 }; } }, orderBox: { update: async ({ where, data }: any) => { boxTracking.push([where.id, data.carrierTrackingNumber]); } }, shipmentLabel: { upsert: async ({ create }: any) => { labels.push(create); } }, connectorCallLog: { create: async () => ({}) } }) };
  const connector: any = { post: async () => ({ status: 200, body: response }), label: async () => Buffer.from('%PDF-test') };
  const service = new NextslsDpdShipmentService(prisma, { connection: () => profile, accountFingerprint: () => 'fingerprint' } as any, connector, {} as any);
  assert.equal((await service.pollLabels('order1')).pendingLabels, true);
  assert.equal(labels.length, 0);
  response = { status: 1, data: { shipment: { relabel: 0, tracking_number: 'DPD-MASTER', parcels: [
    { ext_number: 'BOX-2', tracking_number: 'DPD-2', label_url: 'https://dfscom.nextsls.com/2.pdf' },
    { ext_number: 'BOX-1', tracking_number: 'DPD-1', label_url: 'https://dfscom.nextsls.com/1.pdf' },
  ] } } };
  assert.equal((await service.pollLabels('order1')).labelCount, 2);
  assert.deepEqual(boxTracking, [['box1', 'DPD-1'], ['box2', 'DPD-2']]);
  assert.deepEqual(labels.map(label => label.trackingNumber), ['DPD-1', 'DPD-2']);
  assert.equal(updates[0].carrierTrackingNumber, 'DPD-MASTER');
});
