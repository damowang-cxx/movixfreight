import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as XLSX from 'xlsx';
import { buildCustomerBill, customerBillWhere } from './customer-bill-export';
import { BillingService } from './billing.service';

function record(id = '1'): any {
  return { id, status: 'CONFIRMED', confirmedAt: new Date('2026-12-28T10:00:00Z'), finalAmount: '53.00',
    order: { orderNo: `ORD-${id}`, clientReference: '000123', carrierTrackingNumber: '000999', customer: { username: '客户A' }, service: { name: 'FedEx' }, shipmentStatus: 'GENERATED', feeStatus: 'RECONCILED', recipientCountryCode: 'ES', recipientPostcode: '00123', createdAt: new Date('2026-12-27T15:44:43Z'), supplierActualWeightKg: '10', finalChargeableWeightKg: '10', currency: 'EUR', boxes: [{ lengthCm: '40', widthCm: '30', heightCm: '30', weightKg: '10' }], feeLines: [] },
    recalculations: [{ asOfDate: new Date('2026-12-27T15:44:43Z'), quoteSnapshot: { customerBaseFreight: '10', fuelFee: '2', fuelSurcharge: { percent: '20' }, registrationFee: '1', operationFee: '0', remoteFee: '3', supplierTotalCost: '99999', supplierSecret: 'SECRET', calculatedChargeableWeightsKg: ['11'], surchargeItems: [{ code: 'AHS_WEIGHT', name: '超重', price: '37', cost: '10.80' }] } }] };
}
const countries = new Map([['ES', '西班牙']]);
function sheet(records: any[]) {
  const file = buildCustomerBill(records, countries, { customerId: 'a' });
  const book = XLSX.read(file.content, { type: 'buffer' });
  return { book, rows: XLSX.utils.sheet_to_json<any>(book.Sheets['客户账单'], { defval: '' }) };
}

test('客户账单字段、动态费用、币种及客户价格正确，不导出供应商成本，标识符保持文本', () => {
  const second = record('2'); second.order.currency = 'GBP'; second.finalAmount = '12'; second.recalculations[0].quoteSnapshot = { customerBaseFreight: '10', fuelFee: '2', fuelSurcharge: { percent: '20' }, surchargeItems: [] };
  const { book, rows } = sheet([record(), second]);
  assert.equal(rows[0]['用户'], '客户A'); assert.equal(rows[0]['客户参考号'], '000123'); assert.equal(rows[0]['邮编'], '00123');
  assert.equal(rows[0]['收件人国家'], '西班牙'); assert.equal(rows[0]['体积'], 0.036); assert.equal(rows[0]['收费重(KG)'], 11);
  assert.equal(rows[0]['基础运费'], 10); assert.equal(rows[0]['燃油率'], 0.2); assert.equal(rows[0]['燃油附加费'], 2);
  assert.equal(rows[0]['超重附加费'], 37); assert.equal(rows[0]['偏远附加费'], 3); assert.equal(rows[0]['挂号费'], 1);
  assert.equal(rows[0]['应收总费用'], 53); assert.equal(rows[1]['超重附加费'], 0); assert.equal(rows[1]['币种'], 'GBP');
  assert.equal(rows[0]['下单时间'], '2026-12-27 23:44:43'); assert.equal(rows[0]['计费时间'], rows[0]['下单时间']);
  assert.ok(!JSON.stringify(rows).includes('SECRET')); assert.ok(!JSON.stringify(rows).includes('99999'));
  const header = XLSX.utils.sheet_to_json<string[]>(book.Sheets['客户账单'], { header: 1 })[0];
  assert.ok(!header.includes('超标尺寸附加费'));
  const referenceCell = book.Sheets['客户账单'].C2; assert.equal(referenceCell.t, 's');
  assert.ok(!header.some(value => /成本|利润/.test(value)));
});

test('确认调整、历史未分项、原始费用快照及多件尺寸均保持每票一行与总额一致', () => {
  const adjusted = record(); adjusted.finalAmount = '50';
  assert.equal(sheet([adjusted]).rows[0]['应收调整'], -3);
  const legacy = record(); legacy.recalculations = []; legacy.order.feeLines = []; legacy.order.clientReference = null;
  const row = sheet([legacy]).rows[0]; assert.equal(row['基础运费'], ''); assert.equal(row['未分项应收费用'], 53); assert.equal(row['客户参考号'], '');
  legacy.finalAmount = '15'; legacy.order.feeLines = [{ feeType: 'SUPPLIER_WEIGHT_FREIGHT', amount: '7' }, { feeType: 'SERVICE_PROFIT', amount: '3' }, { feeType: 'FUEL', amount: '2', snapshot: { percent: '20' } }, { feeType: 'SURCHARGE_AHS_DIMENSION', amount: '3', snapshot: { code: 'AHS_DIMENSION', cost: '0.50' } }];
  legacy.order.boxes.push({ lengthCm: '50', widthCm: '20', heightCm: '10', weightKg: '2' });
  const result = sheet([legacy]).rows; assert.equal(result.length, 1); assert.equal(result[0]['基础运费'], 10); assert.equal(result[0]['超标尺寸附加费'], 3); assert.equal(result[0]['客户长度'], '40\n50'); assert.equal(result[0]['件数'], 2);
  for (const change of [{ status: 'PENDING_FINANCE_CONFIRMATION' }, { confirmedAt: null }]) assert.throws(() => sheet([{ ...record(), ...change }]), /未确认/);
  const cancelled = record(); cancelled.order.shipmentStatus = 'CANCELLED'; assert.throws(() => sheet([cancelled]), /取消/);
});

test('导出筛选仅查询确认提单，客户与日期可组合，含结束日且正确处理荷兰夏令时', () => {
  const where: any = customerBillWhere({ customerId: 'a', startDate: '2026-12-27', endDate: '2026-12-27' });
  assert.equal(where.status, 'CONFIRMED'); assert.equal(where.order.feeStatus, 'RECONCILED'); assert.equal(where.order.customerId, 'a');
  assert.equal(where.order.createdAt.gte.toISOString(), '2026-12-26T16:00:00.000Z'); assert.equal(where.order.createdAt.lt.toISOString(), '2026-12-27T16:00:00.000Z');
  const dst: any = customerBillWhere({ startDate: '2026-03-29', endDate: '2026-03-29', timeZone: 'Europe/Amsterdam', dateField: 'CONFIRMED' });
  assert.equal(dst.confirmedAt.gte.toISOString(), '2026-03-28T23:00:00.000Z'); assert.equal(dst.confirmedAt.lt.toISOString(), '2026-03-29T22:00:00.000Z');
  assert.equal(dst.order.createdAt, undefined);
  assert.equal((customerBillWhere({ customerId: 'a' }).order as any).createdAt, undefined);
  for (const filter of [{}, { startDate: '2026-01-01' }, { startDate: '2026-02-30', endDate: '2026-03-01' }, { startDate: '2026-02-02', endDate: '2026-01-01' }]) assert.throws(() => customerBillWhere(filter));
});

test('导出绑定会计确认快照，多箱重量求和，更新配置或出现其他重算记录不改变结算；调整单独列出', () => {
  const r = record();
  const confirmed = { ...r.recalculations[0], reconciliationId: r.id, settlementSnapshotVersion: 1, recalculationId: 'confirmed-calculation',
    quoteSnapshot: { ...r.recalculations[0].quoteSnapshot, calculatedChargeableWeightsKg: ['27', '0.5'] } };
  r.order.feeLines = [
    { feeType: 'FINAL_RECEIVABLE', isFinal: true, snapshot: { ...confirmed, reconciliationId: 'another-record', quoteSnapshot: { calculatedChargeableWeightsKg: ['999'] } } },
    { feeType: 'FINAL_RECEIVABLE', isFinal: true, snapshot: confirmed },
  ];
  r.recalculations[0] = { asOfDate: new Date('2030-01-01'), quoteSnapshot: { calculatedChargeableWeightsKg: ['888'], customerBaseFreight: '888', fuelFee: '99' } };
  r.finalAmount = '50';
  const row = sheet([r]).rows[0];
  assert.equal(row['收费重(KG)'], 27.5); assert.equal(row['基础运费'], 10); assert.equal(row['燃油附加费'], 2);
  assert.equal(row['超重附加费'], 37); assert.equal(row['应收调整'], -3); assert.equal(row['应收总费用'], 50);
  assert.equal(row['计费时间'], row['下单时间']);
  confirmed.quoteSnapshot.calculatedChargeableWeightsKg = ['NaN'];
  assert.throws(() => sheet([r]), /结算快照缺少有效收费重/);
});

test('导出不调用报价或写入账务，无符合条件记录时提示，查询有上限', async () => {
  let query: any;
  const service = new BillingService({ orderReconciliation: { findMany: async (args: any) => { query = args; return [record()]; } }, country: { findMany: async () => [{ code: 'ES', chineseName: '西班牙' }] } } as any, {} as any, {} as any);
  const result = await service.exportCustomerBill({ customerId: 'a' }); assert.ok(result.content.length > 0); assert.equal(query.take, 20001); assert.equal(query.where.status, 'CONFIRMED');
  const empty = new BillingService({ orderReconciliation: { findMany: async () => [] } } as any, {} as any, {} as any);
  await assert.rejects(empty.exportCustomerBill({ customerId: 'a' }), /没有已确认/);
});
