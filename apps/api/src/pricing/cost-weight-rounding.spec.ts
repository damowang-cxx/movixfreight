import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Prisma } from '@prisma/client';
import { PricingService } from './pricing.service';

function fixture(measurementMethod = 'PER_SHIPMENT', billingMethod = 'WEIGHT') {
  const d = (value: string | number) => new Prisma.Decimal(value);
  let divisor = 5000;
  const fuels: any[] = [];
  const tables: Record<string, any> = {
    half: { versionNo: 'half', weightRoundingStepKg: d('0.5') },
    whole: { versionNo: 'whole', weightRoundingStepKg: d(1) },
    legacy: { versionNo: 'legacy', weightRoundingStepKg: null },
  };
  const pricing = new PricingService({
    country: { createMany: async () => ({}), findFirst: async () => ({ code: 'NL' }) },
    service: { findUnique: async ({ where, include }: any) => ({
      enabled: true, supplierId: where.id, code: where.id, measurementMethod, billingMethod, volumetricDivisor: d(divisor),
      supplier: { enabled: true, carrier: { enabled: true, fuelSurcharges: fuels.filter(row => row.effectiveFrom <= include.supplier.include.carrier.include.fuelSurcharges.where.effectiveFrom.lte && row.effectiveTo >= include.supplier.include.carrier.include.fuelSurcharges.where.effectiveTo.gte) } },
    }) },
    supplierCostVersion: { findMany: async ({ where }: any) => [{
      ...tables[where.supplierConnectionId], currency: 'EUR', minWeightKg: d(0), maxWeightKg: d(100), minBoxes: 1, maxBoxes: 10,
      rows: [{
        countryCode: 'NL', postcodeRuleType: 'DEFAULT', postcodeRuleStart: '',
        minimumPerBox: d(0), minimumPerShipment: d(0), registrationFee: d(0), operationFeePerKg: d('0.1'),
        tiers: [
          { minKg: d(0), maxKg: d('26.5'), fixedAmount: d(2), billingUnit: 'PER_KG' },
          { minKg: d('26.501'), maxKg: d(100), fixedAmount: d(3), billingUnit: 'PER_KG' },
        ],
      }],
    }] },
  } as any);
  (pricing as any).resolveProfitVersion = async () => ({
    version: { versionNo: 'profit', id: 'profit', scope: 'DEFAULT' },
    row: { countryCode: 'NL', mode: 'FIXED_AMOUNT', value: d(0) },
  });
  (pricing as any).setBillingMethod = (method: string) => { billingMethod = method; };
  (pricing as any).setDivisor = (value: number) => { divisor = value; };
  (pricing as any).fuelRates = fuels;
  return pricing;
}

test('供应商成本表独立控制进位，进位后查重量档并计算每公斤费用', async () => {
  const pricing = fixture();
  const half = await pricing.quote('customer', 'half', 'NL', ['26.2']);
  const whole = await pricing.quote('customer', 'whole', 'NL', ['26.2']);
  const legacy = await pricing.quote('customer', 'legacy', 'NL', ['26.2']);
  assert.deepEqual(half.calculatedChargeableWeightsKg, ['26.500']);
  assert.deepEqual(whole.calculatedChargeableWeightsKg, ['27.000']);
  assert.deepEqual(legacy.calculatedChargeableWeightsKg, ['26.2']);
  assert.deepEqual(whole.unroundedChargeableWeightsKg, ['26.2']);
  assert.equal(whole.weightRoundingStepKg, '1');
  assert.equal(legacy.weightRoundingStepKg, null);
  assert.equal(half.weightFreight, '53.00');
  assert.equal(whole.weightFreight, '81.00');
  assert.equal(whole.operationFee, '2.70');
  assert.equal(whole.total, '83.70');
  const final = await pricing.quote('customer', 'whole', 'NL', ['26.2'], undefined, [], { useProvidedChargeableWeights: true });
  assert.equal(final.total, whole.total);
});

test('按箱逐箱进位，按票整票进位', async () => {
  const byBox = await fixture('PER_BOX').quote('customer', 'whole', 'NL', ['1.1', '1.1']);
  const byShipment = await fixture().quote('customer', 'whole', 'NL', ['2.2']);
  const byShipmentWithBoxes = await fixture().quote('customer', 'whole', 'NL', ['1.1', '1.1']);
  assert.deepEqual(byBox.calculatedChargeableWeightsKg, ['2.000', '2.000']);
  assert.deepEqual(byShipment.calculatedChargeableWeightsKg, ['3.000']);
  assert.deepEqual(byShipmentWithBoxes.calculatedChargeableWeightsKg, ['3.000']);
  assert.equal(byBox.weightFreight, '8.00');
  assert.equal(byShipment.weightFreight, '6.00');
});

test('实重体积重取大后进位，保留精度避免临界重量少进一档', async () => {
  const pricing = fixture('PER_SHIPMENT', 'MAX_ACTUAL_OR_VOLUMETRIC');
  const boxes = [{ lengthCm: '65', widthCm: '52', heightCm: '39' }];
  const quote = await pricing.quote('customer', 'whole', 'NL', ['13.8'], undefined, boxes);
  assert.deepEqual(quote.unroundedChargeableWeightsKg, ['26.364']);
  assert.deepEqual(quote.calculatedChargeableWeightsKg, ['27.000']);
  const boundary = await pricing.quote('customer', 'whole', 'NL', ['13.8'], undefined, [{ lengthCm: '50.01', widthCm: '50.01', heightCm: '51.98' }]);
  assert.deepEqual(boundary.calculatedChargeableWeightsKg, ['27.000']);
  const legacy = await pricing.quote('customer', 'legacy', 'NL', ['13.8'], undefined, boxes);
  assert.deepEqual(legacy.calculatedChargeableWeightsKg, ['26.364']);
  const final = await pricing.quote('customer', 'whole', 'NL', ['26.2'], undefined, boxes, { useProvidedChargeableWeights: true });
  assert.deepEqual(final.unroundedChargeableWeightsKg, ['26.2']);
  assert.deepEqual(final.calculatedChargeableWeightsKg, ['27.000']);
});


test('账单重算重新应用最新服务取大配置、系数和进位，保留账单收费重下限', async () => {
  const pricing: any = fixture('PER_SHIPMENT', 'WEIGHT');
  const boxes = [{ weightKg: '13.8', lengthCm: '65', widthCm: '52', heightCm: '39', finalChargeableWeightKg: '13.8' }];
  const options = { useProvidedChargeableWeights: true, recalculateMeasurement: true };
  assert.deepEqual((await pricing.quote('c', 'whole', 'NL', ['13.8'], undefined, boxes, options)).calculatedChargeableWeightsKg, ['14.000']);
  pricing.setBillingMethod('MAX_ACTUAL_OR_VOLUMETRIC');
  const large = await pricing.quote('c', 'whole', 'NL', ['13.8'], undefined, boxes, options);
  assert.deepEqual(large.calculatedChargeableWeightsKg, ['27.000']); assert.deepEqual(large.weightCalculation.volumetricWeightsKg, ['26.364']);
  assert.deepEqual((await pricing.quote('c', 'whole', 'NL', ['40'], undefined, boxes, options)).calculatedChargeableWeightsKg, ['40.000']);
  pricing.setDivisor(2500);
  assert.deepEqual((await pricing.quote('c', 'whole', 'NL', ['13.8'], undefined, boxes, options)).calculatedChargeableWeightsKg, ['53.000']);
  const perBox = fixture('PER_BOX', 'MAX_ACTUAL_OR_VOLUMETRIC');
  assert.deepEqual((await perBox.quote('c', 'whole', 'NL', ['13.8', '30'], undefined, [boxes[0], boxes[0]], options)).calculatedChargeableWeightsKg, ['27.000', '30.000']);
});

test('同服务多周燃油按下单时刻选择，重算采用该周当前配置，周边界不串费率', async () => {
  const pricing: any = fixture();
  for (const [start, end, percent] of [['2026-11-01', '2026-11-30', '25'], ['2026-12-01', '2026-12-06', '26'], ['2026-12-07', '2026-12-13', '27']]) pricing.fuelRates.push({ effectiveFrom: new Date(start + 'T00:00:00Z'), effectiveTo: new Date(end + 'T23:59:59.999Z'), percent: new Prisma.Decimal(percent) });
  const read = (date: string) => pricing.quote('c', 'whole', 'NL', ['10'], undefined, [], { asOf: new Date(date) });
  assert.equal((await read('2026-11-30T23:59:59.999Z')).fuelSurcharge.percent, '25');
  assert.equal((await read('2026-12-01T00:00:00Z')).fuelSurcharge.percent, '26');
  assert.equal((await read('2026-12-07T00:00:00Z')).fuelSurcharge.percent, '27');
  pricing.fuelRates[1].percent = new Prisma.Decimal('28');
  assert.equal((await read('2026-12-04T12:00:00Z')).fuelSurcharge.percent, '28');
  assert.equal((await read('2026-12-14T00:00:00Z')).fuelFee, '0.00');
});
