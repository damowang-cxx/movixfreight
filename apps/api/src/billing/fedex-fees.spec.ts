import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Prisma } from '@prisma/client';
import { BillingService } from './billing.service';
import { fedexFeeBreakdown, summarizeFedExFees } from './fedex-fees';

const example = [
  { label: 'Transportkosten', amount: '209.10' },
  { label: 'Korting', amount: '-200.11' },
  { label: 'Brandstoftoeslag', amount: '3.07' },
  { label: 'Demand Surcharge', amount: '5.40' },
  { label: 'Nederland BTW 21.%', amount: '3.67' },
];

test('FedEx 折扣归入基础运费，税额仅留档，三类费用组成实际对账金额', () => {
  const result = summarizeFedExFees(example);
  assert.equal(result.baseFreight, '8.99');
  assert.equal(result.fuel, '3.07');
  assert.equal(result.surcharges, '5.40');
  assert.equal(result.total, '17.46');
  assert.equal(result.excludedTax, '3.67');
  assert.equal(result.items[1].category, 'BASE');
  assert.equal(result.items[1].amount, '-200.11');
  assert.equal(result.items[4].category, 'TAX');
});

test('Demand、重量处理、包装和偏远费用归入附加费，兼容不同横线与大小写', () => {
  const result = summarizeFedExFees([
    { label: 'Toeslag bij grote vraag - AHS', amount: '3.00' },
    { label: 'Bijkomende toeslagen – afwijkend gewicht', amount: '11.50' },
    { label: 'Aanvullende verwerkingskosten - pakket', amount: '7.50' },
    { label: 'Buiten het afleveringsgebied Tier C', amount: '21.00' },
    { label: '  demand   surcharge ', amount: '5.40' },
  ]);
  assert.equal(result.surcharges, '48.40');
  assert.ok(result.items.every((item) => item.category === 'SURCHARGE'));
  const unknown = summarizeFedExFees([{ label: 'New charge', amount: '1.00' }]);
  assert.equal(unknown.items[0].category, 'UNKNOWN');
  assert.equal(unknown.unclassified, '1.00');
});

test('历史导入的原始费用可直接分类，供应商费用与客户燃油费分别处理', () => {
  const rawData = { source: 'fedex-xlsx', fees: example };
  assert.equal(fedexFeeBreakdown(rawData)?.total, '17.46');
  assert.equal(fedexFeeBreakdown({ source: 'manual-standardized-entry', fees: example }), null);
  assert.equal(fedexFeeBreakdown({ source: 'fedex-xlsx', fees: [{ label: 'fee', amount: 'NaN' }] }), null);
  const service = new BillingService({} as any, {} as any, {} as any);
  const cost = (service as any).compareSupplierCost({
    rawData, currency: 'EUR', supplierFinalCost: new Prisma.Decimal('17.46'),
  }, { currency: 'EUR', supplierBaseFreight: '8.00', supplierTotalCost: '8.50', fuelFee: '99.00' });
  assert.equal(cost.components[0].difference, '0.99');
  assert.equal(cost.components[1].system, '99.00');
  assert.equal(cost.components[1].difference, null);
  assert.equal(cost.components[2].system, null);
  assert.equal(cost.system, null);
  assert.equal(cost.difference, null);
  assert.equal(cost.incomplete, true);
});

test('供应商提供的全部附加费名称按中英文别名识别，保留每项实际金额和来源', () => {
  const cases = [
    ['Kosten voor aangegeven vervoerswaarde', 'DECLARED_VALUE'],
    ['Oversize kosten', 'OVERSIZE'],
    ['Bijkomende toeslagen – afwijkend gewicht', 'AHS_WEIGHT'],
    ['Bijkomende toeslagen – afwijkende afmetingen', 'AHS_DIMENSION'],
    ['Adrescorrectie', 'ADDRESS_CORRECTION'],
    ['Aanvullende verwerkingskosten - pakket', 'AHS_PACKAGING'],
    ['Declared Value Charge', 'DECLARED_VALUE'],
    ["Add'l Handling-Dimension", 'AHS_DIMENSION'],
    ["Add'l Handling-Weight", 'AHS_WEIGHT'],
    ['Buiten het afleveringsgebied Tier B/Out of Delivery Area Tier B', 'ODA_B'],
    ['Buiten het afleveringsgebied Tier C/Out of Delivery Area Tier C', 'ODA_C'],
    ['Verwerkingskosten voor inkomende zendingen', 'INBOUND_PROCESSING'],
    ['Demand Surcharge', 'DEMAND'],
    ["Toeslag bij grote vraag - AHS/Demand-Add'l Handling", 'DEMAND_AHS'],
    ['Demand-Oversize', 'DEMAND_OVERSIZE'],
    ["Add'l Handling-Packaging", 'AHS_PACKAGING'],
    ['Third Party Billing', 'THIRD_PARTY_BILLING'],
    ['Inbound per package', 'INBOUND_PACKAGE'],
    ['Storage per package per day', 'STORAGE'],
    ['Labeling per package', 'LABELING'],
    ['Outbound per package', 'OUTBOUND_PACKAGE'],
    ['Destroying per pakket', 'DESTRUCTION'],
    ['Buiten het afleveringsgebied Tier B', 'ODA_B'],
    ['Out of Delivery Area Tier B', 'ODA_B'],
    ['Out of Delivery Area Tier C', 'ODA_C'],
    ["Demand-Add'l Handling", 'DEMAND_AHS'],
    ['  ADD’L   HANDLING — DIMENSION  ', 'AHS_DIMENSION'],
  ];
  const fees = cases.map(([label], index) => ({ label, amount: `${index + 1}.23`, labelColumn: 'CA', amountColumn: 'CB', lineNo: 5 }));
  const result = summarizeFedExFees(fees);
  assert.equal(result.items.length, 27);
  assert.equal(result.surcharges, '384.21');
  assert.equal(result.unclassified, '0.00');
  result.items.forEach((item, index) => {
    assert.equal(item.category, 'SURCHARGE');
    assert.equal(item.code, cases[index][1]);
    assert.equal(item.label, fees[index].label);
    assert.equal(item.amount, fees[index].amount);
    assert.equal(item.labelColumn, 'CA');
    assert.equal(item.amountColumn, 'CB');
    assert.equal(item.lineNo, 5);
  });
  assert.equal(result.items[13].name, '旺季额外处理附加费');
});
