import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Prisma } from '@prisma/client';
import { BillingService } from './billing.service';
import { PricingService } from '../pricing/pricing.service';
import { validateRules } from '../pricing/surcharge-rules';

// Invoice 132728021, Data rows 926–930: shipment freight is rated per shipment,
// while the configured handling rule must inspect each physical package.
function fixture() {
  const d = (v: string | number) => new Prisma.Decimal(v);
  const declared = ['16.3', '15.55', '15.9', '14.75'];
  const actual = ['16.4', '15.6', '17.1', '14.8'];
  const rated = ['26', '27.3', '25.7', '25.7'];
  const tracking = ['386415464043', '386415464054', '386415464065', '386415464076'];
  const rules = validateRules([{ code: 'AHS_WEIGHT', enabled: true, formula: '{chargeable_weight} >= 25 or {weight} >= 25 or {volume} >= 25 or {actual_volume} >= 25', unit: 'PER_BOX', cost: '10.80', price: '37', levelPrices: {} }]);
  const config: any = { code: 's', enabled: true, supplierId: 'supplier', billingMethod: 'MAX_ACTUAL_OR_VOLUMETRIC', measurementMethod: 'PER_SHIPMENT', volumetricDivisor: d(5000), overweightRule: { version: 1, rules }, supplier: { enabled: true, carrier: { enabled: true, name: 'FedEx', fuelSurcharges: [] } } };
  const pricing = new PricingService({ country: { createMany: async () => ({}), findFirst: async () => ({ code: 'ES' }) }, service: { findUnique: async () => config }, customerLevelAssignment: { findMany: async () => [] }, supplierCostVersion: { findMany: async () => [{ versionNo: 'cost', currency: 'EUR', minWeightKg: d(0), maxWeightKg: d(1000), minBoxes: 1, maxBoxes: 10, weightRoundingStepKg: d(1), rows: [{ countryCode: 'ES', postcodeRuleType: 'DEFAULT', postcodeRuleStart: '', minimumPerBox: d(0), minimumPerShipment: d(0), registrationFee: d(0), operationFeePerKg: d(0), tiers: [{ minKg: d(0), maxKg: d(1000), fixedAmount: d(1), billingUnit: 'PER_KG' }] }] }] } } as any);
  (pricing as any).resolveProfitVersion = async () => ({ version: { id: 'p', versionNo: 'p', scope: 'DEFAULT' }, row: { countryCode: 'ES', mode: 'FIXED_AMOUNT', value: d(0) } });
  const order: any = { id: 'o', orderNo: 'ORD-20261209-7939C904', createdAt: new Date('2026-12-09T10:00:00Z'), customerId: 'c', serviceId: 's', recipientCountryCode: 'ES', recipientPostcode: '28906', currency: 'EUR', shipmentStatus: 'GENERATED', feeStatus: 'RECONCILIATION_PENDING', supplierActualWeightKg: d('62.6'), finalChargeableWeightKg: d('104.7'), service: { measurementMethod: 'PER_SHIPMENT' }, boxes: declared.map((v, i) => ({ id: `box-${i}`, boxNo: `BOX-${i + 1}`, weightKg: d(v), lengthCm: d(50), widthCm: d(40), heightCm: d(40), finalChargeableWeightKg: null, carrierTrackingNumber: null, label: null })) };
  const rawData: any = { source: 'fedex-xlsx', packages: tracking.map((v, i) => ({ trackingNumber: v, actualWeightKg: actual[i], chargeableWeightKg: rated[i] })), fees: [{ label: 'Transportkosten', amount: '40.63' }, { label: 'Demand Surcharge', amount: '21.00' }] };
  const record: any = { id: 'r', orderId: 'o', status: 'PENDING_FINANCE_CONFIRMATION', order, sourceLine: { rawData } };
  const saved: any[] = [];
  const call: any = { requestPayload: { requestedShipment: { requestedPackageLineItems: order.boxes.map((box: any, i: number) => ({ sequenceNumber: String(i + 1), weight: { units: 'KG', value: Number(box.weightKg) }, dimensions: { units: 'CM', length: 50, width: 40, height: 40 } })) } }, responsePayload: { output: { transactionShipments: [{ pieceResponses: tracking.map((v, i) => ({ sequenceNumber: i + 1, trackingNumber: v })).reverse() }] } } };
  const tx: any = { orderReconciliation: { findUniqueOrThrow: async () => record }, orderPriceRecalculation: { create: async ({ data }: any) => { saved.push(data); return { id: 'saved', ...data }; } } };
  const prisma: any = { orderReconciliation: { findUnique: async () => record }, connectorCallLog: { findFirst: async () => call }, $transaction: async (run: any) => run(tx) };
  return { billing: new BillingService(prisma, {} as any, pricing), order, rawData, config, saved, call };
}

test('本票四箱按账单逐箱收费重命中新超重规则，运费仍按整票105kg，旧单通过打单序号恢复映射', async () => {
  const f = fixture();
  const result = await f.billing.recalculate('r', {}, 'finance');
  assert.deepEqual(result.quote.calculatedChargeableWeightsKg, ['105.000']);
  assert.deepEqual(result.quote.weightCalculation.actualWeightsKg, ['16.4', '15.6', '17.1', '14.8']);
  assert.deepEqual(result.quote.weightCalculation.supplierPackageChargeableWeightsKg, ['26', '27.3', '25.7', '25.7']);
  assert.deepEqual(result.quote.weightCalculation.surchargeChargeableWeightsKg, ['26.000', '28.000', '26.000', '26.000']);
  const fee = result.quote.surchargeItems.find(item => item.code === 'AHS_WEIGHT')!;
  assert.ok(fee, '四箱收费重均 >=25，应命中超重规则');
  assert.deepEqual(fee.matchedBoxes, [1, 2, 3, 4]); assert.equal(fee.quantity, 4); assert.equal(fee.price, '43.20');
  assert.equal(result.quote.invoiceSurchargeSupplement, '21.00'); assert.equal(result.quote.total, '169.20');
  assert.equal(f.saved[0].quoteSnapshot.surchargeItems[0].quantity, 4);
  f.config.overweightRule.rules[0].unit = 'PER_SHIPMENT';
  const perShipment = await f.billing.recalculate('r', {}, 'finance');
  assert.equal(perShipment.quote.surchargeItems[0].quantity, 1); assert.equal(perShipment.quote.surchargeItems[0].price, '10.80');
});

test('历史响应从completedPackageDetails的包裹序号恢复，重复规格无法确定箱号时不会猜测', async () => {
  const f = fixture();
  const shipment = f.call.responsePayload.output.transactionShipments[0];
  shipment.completedShipmentDetail = { completedPackageDetails: shipment.pieceResponses.map((piece: any) => ({ sequenceNumber: piece.sequenceNumber, trackingIds: [{ trackingNumber: piece.trackingNumber }] })) };
  shipment.pieceResponses = [];
  assert.equal((await f.billing.recalculate('r', {}, 'finance')).quote.surchargeItems[0].quantity, 4);
  const ambiguous = fixture();
  ambiguous.order.boxes[1].weightKg = ambiguous.order.boxes[0].weightKg;
  await assert.rejects(ambiguous.billing.recalculate('r', {}, 'finance'), /无法匹配.*箱号/);
  assert.equal(ambiguous.saved.length, 0);
});

test('逐箱重量按运单匹配而非Excel行序，无法恢复历史箱号时明确报错，不保存未命中的假正常结果', async () => {
  const f = fixture();
  f.order.boxes.forEach((box: any, i: number) => { box.carrierTrackingNumber = f.rawData.packages[i].trackingNumber; });
  f.rawData.packages.reverse();
  assert.equal((await f.billing.recalculate('r', {}, 'finance')).quote.surchargeItems[0].quantity, 4);
  const broken = fixture(); broken.call.responsePayload.output.transactionShipments[0].pieceResponses[0].sequenceNumber = null;
  await assert.rejects(broken.billing.recalculate('r', {}, 'finance'), /无法匹配.*箱号/);
  assert.equal(broken.saved.length, 0);
});
