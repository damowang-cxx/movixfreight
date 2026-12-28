import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Prisma } from '@prisma/client';
import { evaluateFormula, validateRules, calculateSurcharges, type Variables } from './surcharge-rules';
import { PricingService } from './pricing.service';

const box: Variables = { weight: '32', length: '121', width: '50', height: '40', actual_volume: '0.242', volume: '48.4', chargeable_weight: '49' };
const rule = { code: 'AHS_WEIGHT', enabled: true, formula: '{weight} > 31.5\n{chargeable_weight} > 48', unit: 'PER_BOX', cost: '10.80', price: '37.00', levelPrices: { gold: '30.00' } };

test('公式支持全部变量、括号、比较与逻辑优先级，边界使用精确十进制', () => {
  assert.equal(evaluateFormula('{length} + {width} * 2 + {height} * 2 > 300', box), true);
  assert.equal(evaluateFormula('( {weight} > 31.5 and {volume} >= 48.4 ) or {length} < 100', box), true);
  assert.equal(evaluateFormula('{actual_volume} / 2 == 0.121 and {chargeable_weight} <= 49', box), true);
  assert.equal(evaluateFormula('{weight} - 0.5 == 31.5', box), true);
  assert.equal(evaluateFormula('0.1 + 0.2 == 0.3', box), true);
  assert.equal(evaluateFormula('{weight} > 32', box), false);
  for (const formula of ['{weight}>31', 'process.exit ( )', '{unknown} > 1', '( {weight} > 1', '{weight} + 1', '{weight} > 1 and 3', '{weight} < 1 and 3', '1 / 0 > 0', '1 > 0 or 1 / 0 > 1']) assert.throws(() => evaluateFormula(formula, box));
});

test('规则逐箱检测，多行命中不重复收费，等级价格优先，支持按票和停用', () => {
  const rules = validateRules([rule]);
  const result = calculateSurcharges(rules, [box, box], 'gold')[0];
  assert.equal(result.quantity, 2);
  assert.equal(result.cost, '21.60');
  assert.equal(result.price, '60.00');
  assert.deepEqual(result.matchedBoxes, [1, 2]);
  assert.equal(calculateSurcharges(rules, [box])[0].price, '37.00');
  assert.equal(calculateSurcharges(validateRules([{ ...rule, unit: 'PER_SHIPMENT' }]), [box, box])[0].cost, '10.80');
  assert.deepEqual(calculateSurcharges(validateRules([{ ...rule, enabled: false }]), [box]), []);
  assert.deepEqual(calculateSurcharges(rules, [{ ...box, weight: '10', chargeable_weight: '10' }]), []);
  for (const invalid of [[rule, rule], [{ ...rule, cost: '-1' }], [{ ...rule, price: 'NaN' }], [{ ...rule, levelPrices: { gold: '1.001' } }], [{ ...rule, formula: '' }]]) assert.throws(() => validateRules(invalid));
});

function pricingFixture() {
  const d = (v: number | string) => new Prisma.Decimal(v);
  const service: any = { code: 'test', enabled: true, supplierId: 'supplier-1', measurementMethod: 'PER_BOX', billingMethod: 'MAX_ACTUAL_OR_VOLUMETRIC', volumetricDivisor: d(5000), overweightRule: { version: 1, rules: validateRules([rule]) }, supplier: { enabled: true, carrier: { enabled: true, fuelSurcharges: [] } } };
  const prisma: any = {
    country: { createMany: async () => ({}), findFirst: async () => ({ code: 'ES' }) },
    service: { findUnique: async () => service, update: async ({ data }: any) => Object.assign(service, data) },
    customerLevel: { count: async () => 1 },
    customerLevelAssignment: { findMany: async () => [{ customerLevelId: 'gold' }] },
    supplierCostVersion: { findMany: async ({ where }: any) => where.supplierConnectionId === 'supplier-1' ? [{ versionNo: 'v1', currency: 'EUR', minWeightKg: d(0), maxWeightKg: d(1000), minBoxes: 1, maxBoxes: 10, weightRoundingStepKg: d(1), rows: [{ countryCode: 'ES', postcodeRuleType: 'DEFAULT', postcodeRuleStart: '', minimumPerBox: d(0), minimumPerShipment: d(0), registrationFee: d(0), operationFeePerKg: d(0), tiers: [{ minKg: d(0), maxKg: d(1000), fixedAmount: d(10), billingUnit: 'PER_SHIPMENT' }] }] }] : [] },
  };
  const pricing = new PricingService(prisma);
  (pricing as any).resolveProfitVersion = async () => ({ version: { versionNo: 'p1', id: 'p1', scope: 'DEFAULT' }, row: { countryCode: 'ES', mode: 'FIXED_AMOUNT', value: d(0) } });
  return { pricing, service, prisma };
}

test('完整报价分别计入成本和等级应收，进位后检测收费重，历史快照可重算且与新规则隔离', async () => {
  const { pricing, service } = pricingFixture();
  const boxes = [{ weightKg: '32', lengthCm: '121', widthCm: '50', heightCm: '40' }];
  const quote = await pricing.quote('c', 's', 'ES', ['32'], undefined, boxes);
  assert.equal(quote.surchargeItems[0].quantity, 1);
  assert.equal(quote.surchargeCost, '10.80');
  assert.equal(quote.surchargePrice, '30.00');
  assert.equal(quote.supplierTotalCost, '20.80');
  assert.equal(quote.total, '40.00');
  assert.deepEqual(quote.calculatedChargeableWeightsKg, ['49.000']);
  const snapshot = JSON.parse(JSON.stringify(quote.surchargeSnapshot));
  await pricing.saveSurchargeRules('s', [{ ...rule, cost: '20', price: '60', levelPrices: {} }]);
  const changed = await pricing.quote('c', 's', 'ES', ['32'], undefined, boxes);
  assert.equal(changed.total, '70.00');
  const historical = await pricing.quote('c', 's', 'ES', ['49'], undefined, [{ ...boxes[0], finalChargeableWeightKg: '49' }], { useProvidedChargeableWeights: true, surchargeSnapshot: snapshot });
  assert.equal(historical.total, '40.00');
  assert.equal(historical.surchargeCost, '10.80');
  service.overweightRule = { version: 1, rules: [] };
  assert.equal((await pricing.quote('c', 's', 'ES', ['32'], undefined, boxes)).total, '10.00');
});

test('报价拒绝缺失箱数据、重叠等级和不存在的等级配置', async () => {
  const { pricing, prisma } = pricingFixture();
  await assert.rejects(pricing.quote('c', 's', 'ES', ['32']), /实重和长宽高|箱子尺寸/);
  prisma.customerLevelAssignment.findMany = async () => [{ customerLevelId: 'gold' }, { customerLevelId: 'silver' }];
  await assert.rejects(pricing.quote('c', 's', 'ES', ['32'], undefined, [{ weightKg: '32', lengthCm: '121', widthCm: '50', heightCm: '40' }]), /重叠/);
  prisma.customerLevel.count = async () => 0;
  await assert.rejects(pricing.saveSurchargeRules('s', [rule]), /客户等级/);
});


test('按票重算时附加费公式使用重新取大并进位的每箱收费重', async () => {
  const { pricing, service } = pricingFixture();
  service.measurementMethod = 'PER_SHIPMENT';
  service.overweightRule.rules[0].formula = '{chargeable_weight} > 48.5';
  const result = await pricing.quote('c', 's', 'ES', ['32'], undefined, [{ weightKg: '32', lengthCm: '121', widthCm: '50', heightCm: '40', finalChargeableWeightKg: '32' }], { useProvidedChargeableWeights: true, recalculateMeasurement: true });
  assert.deepEqual(result.calculatedChargeableWeightsKg, ['49.000']);
  assert.equal(result.surchargePrice, '30.00');
});
