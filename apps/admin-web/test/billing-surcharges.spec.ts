import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { billingSurchargeRows } from '../src/billing-surcharges';

test('系统命中与账单后补合并核对，同类账单合计，保留逐项来源且不重复客户收费', () => {
  const rows = billingSurchargeRows({ surchargeItems: [
    { code: 'AHS_WEIGHT', name: '超重', cost: '10.80', price: '30.00', matchedBoxes: [1], quantity: 1, formula: '{weight} > 20' },
    { code: 'DEMAND', name: '旺季', cost: '5.40', price: '5.40', source: 'INVOICE', quantity: 1 },
  ] }, [
    { category: 'SURCHARGE', code: 'AHS_WEIGHT', name: '超重', label: "Add'l Handling-Weight", amount: '10.80' },
    { category: 'SURCHARGE', code: 'DEMAND', name: '旺季', label: 'Demand Surcharge', amount: '3.00', labelColumn: 'BS', amountColumn: 'BT', lineNo: 2 },
    { category: 'SURCHARGE', code: 'DEMAND', name: '旺季', label: 'Demand Surcharge', amount: '2.40', labelColumn: 'BS', amountColumn: 'BT', lineNo: 3 },
    { category: 'FUEL', name: '燃油', label: 'Fuel', amount: '3.07' },
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].cost, '10.80'); assert.equal(rows[0].supplier, '10.80'); assert.equal(rows[0].difference, '0.00');
  assert.equal(rows[0].price, '30.00'); assert.deepEqual(rows[0].matchedBoxes, [1]);
  assert.equal(rows[1].source, '账单后补'); assert.equal(rows[1].cost, null); assert.equal(rows[1].difference, null);
  assert.equal(rows[1].supplier, '5.40'); assert.equal(rows[1].price, '5.40'); assert.equal(rows[1].bill.length, 2);
  assert.equal(rows[1].bill[1].lineNo, 3);
});

test('未命中规则保留零成本及公式，账单后补与已包含偏远费不冒充检测成本', () => {
  const rows = billingSurchargeRows({ surchargeSnapshot: { rules: [
    { code: 'AHS_WEIGHT', enabled: true, formula: '{weight} > 30' },
    { code: 'OVERSIZE', enabled: false, formula: '{length} > 200' },
  ] }, surchargeItems: [{ code: 'AHS_WEIGHT', name: '超重', cost: '10.80', price: '10.80', source: 'INVOICE' }],
  invoiceSurchargeItems: [{ code: 'ODA_B', source: 'SYSTEM' }] }, [
    { category: 'SURCHARGE', code: 'AHS_WEIGHT', name: '超重', label: 'Weight', amount: '10.80' },
    { category: 'SURCHARGE', code: 'ODA_B', name: '偏远B', label: 'ODA', amount: '5.50' },
  ]);
  assert.equal(rows.length, 2); assert.equal(rows[0].cost, '0.00'); assert.equal(rows[0].difference, '10.80'); assert.equal(rows[0].price, '10.80');
  assert.equal(rows[1].source, '已包含偏远费'); assert.equal(rows[1].price, null);
  const unmatched = billingSurchargeRows({ surchargeSnapshot: { rules: [{ code: 'AHS_WEIGHT', enabled: true, formula: '{weight} > 30' }] } });
  assert.equal(unmatched[0].source, '规则未命中'); assert.equal(unmatched[0].price, '0.00'); assert.equal(unmatched[0].formula, '{weight} > 30');
  assert.deepEqual(billingSurchargeRows(null), []);
});
