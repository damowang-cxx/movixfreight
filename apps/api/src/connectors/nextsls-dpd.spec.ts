import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveNextslsDpdService } from './nextsls-dpd-routing';
import { buildNextslsDpdShipment } from './nextsls-dpd.mapper';
import { mapNextslsDpdTracking } from './nextsls-dpd.tracking';

test('DPD district boundaries and Northern Ireland select the downstream cost and service together', () => {
  for (const [postcode, expected] of [
    ['SW1A 1AA', '001'], ['EH1 1AA', '001'], ['AB30 1AA', '001'], ['AB31 1AA', '002'],
    ['AB40 1AA', '001'], ['AB41 1AA', '002'], ['BT1 1AA', '002'], ['IV2 1AA', '002'],
    ['KA26 1AA', '001'], ['KA27 1AA', '002'], ['TR21 1AA', '002'],
  ] as const) assert.equal(resolveNextslsDpdService(postcode).serviceCode, expected, postcode);
  assert.equal(resolveNextslsDpdService('AB31 2CD', '001 EXACT AB31 2CD').serviceCode, '001');
  assert.equal(resolveNextslsDpdService('AB31 3CD', '001 EXACT AB31 2CD').serviceCode, '002');
  assert.equal(resolveNextslsDpdService('SW1A 1AA', '002 SW1-1').serviceCode, '002');
  assert.throws(() => resolveNextslsDpdService('AB3'), /有效的英国邮编/);
  assert.throws(() => resolveNextslsDpdService('AB31 1AA', '002 AB38-31'), /范围倒置/);
});

test('new supplier trace timestamps and delivered status map to internal tracking', () => {
  const result = mapNextslsDpdTracking({ data: { shipment: { status: 'delivered', traces: [{ info: 'DELIVERED', time: 1536198325, location: 'Belfast' }] } } }, 'DPD-1');
  assert.equal(result.status, 'DELIVERED');
  assert.equal(result.events[0]?.status, 'DELIVERED');
  assert.equal(result.events[0]?.city, 'Belfast');
  assert.equal(result.events[0]?.occurredAt.toISOString(), '2018-09-06T01:45:25.000Z');
});

test('new supplier mapper sends the saved selected service and preserves multi-piece box identity', () => {
  const profile: any = { shipper: { name: 'Warehouse', address1: '1 Road', city: 'London', postcode: 'UB7 8JD' } };
  const order: any = { orderNo: 'ORD-1', recipientCountryCode: 'GB', recipientName: 'A', recipientPostcode: 'BT1 1AA', recipientCity: 'Belfast', recipientAddressLine1: '2 Road', supplierRouteSnapshot: { carrierServiceType: '002', packageOrder: ['BOX-2', 'BOX-1'] }, boxes: [
    { boxNo: 'BOX-1', weightKg: 1, lengthCm: 10, widthCm: 10, heightCm: 10, items: [{ chineseName: '书', englishName: 'book', quantity: 1 }] },
    { boxNo: 'BOX-2', weightKg: 2, lengthCm: 20, widthCm: 10, heightCm: 10, items: [{ chineseName: '衣服', englishName: 'clothes', quantity: 1 }] },
  ] };
  const result = buildNextslsDpdShipment(order, profile);
  assert.equal(result.shipment.service, '002');
  assert.deepEqual(result.shipment.parcels.map(parcel => parcel.number), ['BOX-2', 'BOX-1']);
  assert.equal(result.shipment.client_reference, 'ORD-1');
  assert.equal(result.shipment.parcel_count, 2);
  order.supplierRouteSnapshot.supplierReference = 'ORD-123456789ABC';
  order.supplierRouteSnapshot.supplierBoxReferences = [{ boxNo: 'BOX-1', reference: 'P0001' }, { boxNo: 'BOX-2', reference: 'P0002' }];
  const compact = buildNextslsDpdShipment(order, profile);
  assert.equal(compact.shipment.client_reference.length, 16);
  assert.deepEqual(compact.shipment.parcels.map(parcel => parcel.number), ['P0002', 'P0001']);
});
