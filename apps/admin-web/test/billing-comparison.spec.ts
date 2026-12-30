import assert from 'node:assert/strict';
import test from 'node:test';
import { compareCharges, displayAmount, settlementIndicator } from '../src/billing-comparison';

const due = {
  total: '27.80',
  items: [
    { name: '基础运费（含利润）', amount: '12.00' },
    { name: '燃油附加费', amount: '1.80', rate: '15' },
    { name: '超重附加费', amount: '6.00' },
    { name: '超长／超大尺寸附加费', amount: '8.00' },
  ],
};
const paid = {
  total: '20.50',
  items: [
    { name: '预扣基础运费（含利润）', amount: '10.00' },
    { name: '预扣超重附加费', amount: '6.00' },
    { name: '预扣偏远附加费', amount: '3.00' },
    { name: '预扣燃油附加费', amount: '1.50', rate: '15' },
  ],
};

test('按费用名对齐两列，费用顺序和单边费用均不影响差额', () => {
  const { rows, difference } = compareCharges(due, paid);
  assert.deepEqual(rows.map(row => [row.name, row.delta]), [
    ['基础运费（含利润）', 200n], ['燃油附加费', 30n], ['超重附加费', 0n],
    ['超长／超大尺寸附加费', 800n], ['偏远附加费', -300n],
  ]);
  assert.equal(rows[1].paid?.rate, '15');
  assert.equal(rows[3].paid, undefined);
  assert.equal(rows[4].due, undefined);
  assert.equal(difference, 730n);
  assert.equal(settlementIndicator(difference, false).label, '预计补扣');
  assert.equal(settlementIndicator(-70n, false).label, '预计退款');
  assert.equal(settlementIndicator(0n, false).label, '无需调整');
});

test('结算后会计调整、已补扣或退款独立列出，每行差额之和与结算差额一致', () => {
  for (const [name, amount, total, correction] of [
    ['对账退款', '-0.70', '19.80', '-8.00'],
    ['对账补扣', '7.20', '27.70', '-0.10'],
  ]) {
    const { rows, difference } = compareCharges(
      { total, items: [...due.items, { name: '会计确认调整', amount: correction }] },
      { total, items: [...paid.items, { name, amount }] },
    );
    assert.deepEqual(rows.slice(-2).map(row => row.name), ['会计确认调整', name]);
    assert.equal(rows.reduce((sum, row) => sum + row.delta!, 0n), difference);
    assert.equal(settlementIndicator(difference, true).label, '已结清');
  }
});

test('等待供应商账单时不显示退款，未分项的历史预扣只计算总差额', () => {
  const awaiting = compareCharges({ total: null, items: [] }, paid);
  assert.equal(settlementIndicator(awaiting.difference, false).label, '待核算');
  assert.ok(awaiting.rows.every(row => row.delta == null));
  const legacy = compareCharges(due, { total: '20.50', items: [{ name: '下单预扣', amount: '20.50' }] });
  assert.ok(legacy.incomplete);
  assert.ok(legacy.rows.every(row => row.delta == null));
  assert.equal(legacy.difference, 730n);
});

test('按分显示正负金额、零值和不同币种，较大金额保留末位精度', () => {
  assert.equal(displayAmount(0n, 'GBP'), '£0.00');
  assert.equal(displayAmount(-5n, 'EUR'), '−€0.05');
  assert.equal(displayAmount(730n, '', true), '+7.30');
  const compared = compareCharges({ total: '9999999999999999.99', items: [] }, { total: '9999999999999999.98', items: [] });
  assert.equal(compared.difference, 1n);
});
