import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import { BillingService } from './billing.service';
import { buildWeeklyPrecharge, previousShanghaiWeek, type WeeklyPrechargeOrder } from './weekly-precharge-export';

const decimal = (value: string) => new Prisma.Decimal(value);
const filter = { customerId: 'customer-1', currency: 'EUR' } as const;
const week = previousShanghaiWeek(new Date('2026-01-04T16:00:00Z'));

function fee(feeType: string, amount: string, snapshot: Prisma.JsonValue = {}): WeeklyPrechargeOrder['feeLines'][number] {
  return { feeType, amount: decimal(amount), snapshot, currency: 'EUR' };
}

function order(overrides: Partial<WeeklyPrechargeOrder> = {}): WeeklyPrechargeOrder {
  return {
    orderNo: 'ORD-1', carrierTrackingNumber: '000111', clientReference: '000222', createdAt: week.gte,
    currency: 'EUR', customer: { customerNo: 'CUS-1', username: '客户一' }, service: { name: 'FedEx' },
    estimatedChargeableKg: decimal('5.1'), prechargedAmount: decimal('15.00'),
    feeLines: [
      fee('SUPPLIER_WEIGHT_FREIGHT', '8.01', { calculatedChargeableWeightsKg: ['2.5', '3.0'], cost: '内部费用' }),
      fee('SUPPLIER_MINIMUM_BOX_ADJUSTMENT', '1.00'), fee('SUPPLIER_MINIMUM_SHIPMENT_ADJUSTMENT', '0'),
      fee('SERVICE_PROFIT', '1.00'), fee('FUEL', '1.00'), fee('REMOTE', '2.00'), fee('OVERWEIGHT', '0'),
      fee('SUPPLIER_REGISTRATION_FEE', '0.50'), fee('SUPPLIER_OPERATION_FEE', '0'), fee('SURCHARGE_OVERSIZE', '1.50'),
    ],
    ...overrides,
  };
}

function readSheet(file: { content: Buffer }) {
  const workbook = XLSX.read(file.content, { type: 'buffer' });
  const sheet = workbook.Sheets['周预结算单']!;
  return { sheet, rows: XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet) };
}

test('上周按北京时间周一切换，日期范围跨年且不含本周一', () => {
  assert.deepEqual(week, {
    startDate: '2025-12-29', endDate: '2026-01-04',
    gte: new Date('2025-12-28T16:00:00Z'), lt: new Date('2026-01-04T16:00:00Z'),
  });
  assert.equal(previousShanghaiWeek(new Date('2026-01-04T15:59:59.999Z')).startDate, '2025-12-22');
});

test('原始预扣按票导出，附加费分别按实收增加列，未收取的格子留空', () => {
  const noSurcharges = order({ orderNo: 'ORD-2', prechargedAmount: decimal('11.01') });
  noSurcharges.feeLines = noSurcharges.feeLines.filter(line => line.feeType !== 'SURCHARGE_OVERSIZE').map(line =>
    ['REMOTE', 'SUPPLIER_REGISTRATION_FEE'].includes(line.feeType) ? { ...line, amount: decimal('0') } : line);
  const file = buildWeeklyPrecharge([order(), noSurcharges], week);
  const { sheet, rows } = readSheet(file);
  assert.match(file.filename, /CUS-1-EUR-2025-12-29至2026-01-04\.xlsx$/);
  assert.deepEqual(rows[0], {
    '系统运单号': 'ORD-1', '承运商运单号': '000111', '客户参考号': '000222', '下单时间': '2025-12-29 00:00:00', '服务类型': 'FedEx',
    '预估收费重（kg）': 5.5, '基础运费': 10, '燃油附加费': 1, '超长／超大尺寸附加费': 1.5, '偏远附加费': 2, '挂号费': 0.5, '币种': 'EUR', '已预扣合计': 15,
  });
  for (const name of ['超长／超大尺寸附加费', '偏远附加费', '挂号费']) assert.equal(rows[1]![name], undefined);
  assert.equal(rows[2]?.['系统运单号'], '合计 2 票');
  assert.equal(rows[2]?.['已预扣合计'], 26.01);
  assert.equal(sheet.B2?.t, 's');
  const [header] = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 });
  for (const absent of ['操作费', '超重附加费', '费用分项说明']) assert.ok(!header?.includes(absent));
});

test('历史预扣分项缺失时保留原金额和预估收费重', () => {
  const { rows } = readSheet(buildWeeklyPrecharge([order({ feeLines: [] })], week));
  assert.equal(rows[0]?.['费用分项说明'], '分项缺失');
  assert.equal(rows[0]?.['基础运费'], undefined);
  assert.equal(rows[0]?.['燃油附加费'], undefined);
  assert.equal(rows[0]?.['预估收费重（kg）'], 5.1);
  assert.equal(rows[0]?.['已预扣合计'], 15);
});

test('导出按客户、币种及有效运单筛选，已正式出账仍取下单费用，查询只读', async () => {
  const settled = { ...order(), feeStatus: 'RECONCILED', finalReceivableAmount: decimal('99') };
  const service = new BillingService({ order: { findMany: async (query: Prisma.OrderFindManyArgs) => {
    assert.equal(query.where?.customerId, filter.customerId);
    assert.equal(query.where?.currency, filter.currency);
    assert.deepEqual(query.where?.feeStatus, { not: 'REFUNDED' });
    assert.deepEqual(query.where?.shipmentStatus, { in: ['GENERATED', 'RECEIVED', 'RETURNED'] });
    assert.equal(query.where?.isTest, false);
    assert.deepEqual(query.where?.carrierTrackingNumber, { not: null });
    const selection = query.select?.feeLines;
    assert.ok(selection && typeof selection === 'object');
    assert.equal(selection.where?.isFinal, false);
    assert.ok(!(selection.where?.feeType as Prisma.StringFilter).in?.includes('FINAL_RECEIVABLE'));
    return [settled];
  } } } as unknown as ConstructorParameters<typeof BillingService>[0], {} as never, {} as never);
  assert.equal(readSheet(await service.exportWeeklyPrecharge(filter)).rows[0]?.['已预扣合计'], 15);

  const empty = new BillingService({ order: { findMany: async () => [] } } as unknown as ConstructorParameters<typeof BillingService>[0], {} as never, {} as never);
  await assert.rejects(empty.exportWeeklyPrecharge(filter), /上周没有符合条件/);
});
