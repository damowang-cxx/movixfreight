import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import { BillingService } from './billing.service';
import { buildWeeklyPrecharge, previousShanghaiWeek, weeklyPrechargeRange, type WeeklyPrechargeOrder } from './weekly-precharge-export';

const decimal = (value: string) => new Prisma.Decimal(value);
const filter = { customerId: 'customer-1', currency: 'EUR' } as const;
const week = previousShanghaiWeek(new Date('2026-01-04T16:00:00Z'));
const countries = new Map([['DK', '丹麦']]);

function fee(feeType: string, amount: string, snapshot: Prisma.JsonValue = {}): WeeklyPrechargeOrder['feeLines'][number] {
  return { feeType, amount: decimal(amount), snapshot, currency: 'EUR' };
}

function order(overrides: Partial<WeeklyPrechargeOrder> = {}): WeeklyPrechargeOrder {
  return {
    orderNo: 'ORD-1', carrierTrackingNumber: '000111', clientReference: '000222', createdAt: week.gte,
    currency: 'EUR', customer: { customerNo: 'CUS-1', username: '客户一' }, service: { name: 'FedEx' },
    recipientCountryCode: 'DK', boxes: [{ boxNo: '0001', weightKg: decimal('8'), lengthCm: decimal('40'), widthCm: decimal('40'), heightCm: decimal('20') }],
    estimatedChargeableKg: decimal('5.1'), prechargedAmount: decimal('15.00'),
    feeLines: [
      fee('SUPPLIER_WEIGHT_FREIGHT', '8.01', { calculatedChargeableWeightsKg: ['2.5', '3.0'], cost: '内部费用' }),
      fee('SUPPLIER_MINIMUM_BOX_ADJUSTMENT', '1.00'), fee('SUPPLIER_MINIMUM_SHIPMENT_ADJUSTMENT', '0'),
      fee('SERVICE_PROFIT', '1.00'), fee('FUEL', '1.00', { percent: '30' }), fee('REMOTE', '2.00'), fee('OVERWEIGHT', '0'),
      fee('SUPPLIER_REGISTRATION_FEE', '0.50'), fee('SUPPLIER_OPERATION_FEE', '0'), fee('SURCHARGE_OVERSIZE', '1.50'),
    ],
    ...overrides,
  };
}

function readSheet(file: { content: Buffer }) {
  const workbook = XLSX.read(file.content, { type: 'buffer', cellNF: true });
  const sheet = workbook.Sheets['周预结算单']!;
  const notes = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets['账单说明']!, { header: 1 });
  return { sheet, rows: XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet), notes };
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
  const file = buildWeeklyPrecharge([order(), noSurcharges], week, countries);
  const { sheet, rows } = readSheet(file);
  assert.match(file.filename, /CUS-1-EUR-2025-12-29至2026-01-04\.xlsx$/);
  assert.deepEqual(rows[0], {
    '用户': '客户一', '系统运单号': 'ORD-1', '承运商运单号': '000111', '客户参考号': '000222', '服务类型': 'FedEx',
    '收件人国家': 'DK', '收件人国家(中文)': '丹麦', '件数': 1, '实重': 8, '体积(m³)': 0.032, '箱号': '0001',
    '客户长度(CM)': 40, '客户宽度(CM)': 40, '客户高度(CM)': 20, '预估收费重(KG)': 5.5,
    '基础运费': 10, '燃油附加费': 1, '燃油费率': 0.3, '超长／超大尺寸附加费': 1.5, '偏远附加费': 2, '挂号费': 0.5,
    '币种': 'EUR', '应收总费用': 15, '下单时间': '2025-12-29 00:00:00',
  });
  for (const name of ['超长／超大尺寸附加费', '偏远附加费', '挂号费']) assert.equal(rows[1]![name], undefined);
  assert.equal(rows[2]?.['系统运单号'], '合计 2 票');
  assert.equal(rows[2]?.['币种'], 'EUR');
  assert.equal(rows[2]?.['应收总费用'], 26.01);
  assert.equal(sheet.C2?.t, 's');
  assert.equal(sheet.D2?.t, 's');
  assert.equal(sheet.K2?.t, 's');
  assert.equal(sheet.R2?.t, 'n');
  assert.equal(sheet.R2?.w, '30%');
  assert.equal(sheet['!merges'], undefined);
  const [header] = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 });
  assert.deepEqual(header, Object.keys(rows[0]!));
});

test('历史预扣分项缺失时保留原金额和预估收费重，整份无附加费时省略附加费列', () => {
  const { sheet, rows, notes } = readSheet(buildWeeklyPrecharge([order({ feeLines: [], boxes: [] })], week, countries));
  const [headers] = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 });
  assert.deepEqual(headers?.slice(17), ['燃油费率', '币种', '应收总费用', '下单时间']);
  assert.ok(notes.some(([orderNo, reason]) => orderNo === 'ORD-1' && reason === '分项缺失'));
  assert.equal(rows[0]?.['基础运费'], undefined);
  assert.equal(rows[0]?.['燃油附加费'], undefined);
  assert.equal(rows[0]?.['燃油费率'], undefined);
  assert.equal(rows[0]?.['预估收费重(KG)'], 5.1);
  assert.equal(rows[0]?.['件数'], undefined);
  assert.equal(rows[0]?.['实重'], undefined);
  assert.equal(rows[0]?.['箱号'], undefined);
  assert.equal(rows[0]?.['应收总费用'], 15);
});

test('多件提单每箱一行，整票字段合并，后续运单和账单合计不受影响', () => {
  const shipment = order();
  shipment.boxes.push(
    { boxNo: '0002', weightKg: decimal('2.5'), lengthCm: decimal('20'), widthCm: decimal('30'), heightCm: decimal('10') },
    { boxNo: '0003', weightKg: decimal('3.1'), lengthCm: decimal('30'), widthCm: decimal('20'), heightCm: decimal('22') },
    { boxNo: '0004', weightKg: decimal('3.2'), lengthCm: decimal('31'), widthCm: decimal('20'), heightCm: decimal('21') },
  );
  shipment.feeLines = shipment.feeLines.map(line => line.feeType === 'FUEL' ? { ...line, snapshot: { percent: '12.3456' } } : line);
  const { rows, sheet } = readSheet(buildWeeklyPrecharge([shipment, order({ orderNo: 'ORD-2' })], week, countries));
  assert.equal(rows[0]?.['件数'], 4);
  assert.equal(rows[0]?.['体积(m³)'], 0.06422);
  assert.equal(rows[0]?.['应收总费用'], 15);
  assert.equal(rows[0]?.['偏远附加费'], 2);
  assert.deepEqual(rows.slice(0, 4).map(row => ['箱号', '实重', '客户长度(CM)', '客户宽度(CM)', '客户高度(CM)'].map(field => row[field])), [
    ['0001', 8, 40, 40, 20],
    ['0002', 2.5, 20, 30, 10],
    ['0003', 3.1, 30, 20, 22],
    ['0004', 3.2, 31, 20, 21],
  ]);
  for (const row of rows.slice(1, 4)) assert.equal(Object.keys(row).length, 5);
  assert.equal(rows[4]?.['系统运单号'], 'ORD-2');
  assert.equal(rows[4]?.['件数'], 1);
  assert.equal(rows[5]?.['系统运单号'], '合计 2 票');
  assert.equal(rows[5]?.['应收总费用'], 30);
  assert.equal(sheet.R2?.w, '12.3456%');
  const [headers] = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 });
  const packageFields = new Set(['箱号', '实重', '客户长度(CM)', '客户宽度(CM)', '客户高度(CM)']);
  const expectedMerges = headers!.flatMap((name, col) => packageFields.has(name) ? [] : [
    { s: { r: 1, c: col }, e: { r: 4, c: col } },
  ]);
  assert.deepEqual(sheet['!merges'], expectedMerges);
  assert.equal(sheet['!autofilter'], undefined);
});

test('自选历史范围按北京时间含首尾日，拒绝缺少、倒序或无效日期', () => {
  assert.deepEqual(weeklyPrechargeRange({ startDate: '2026-01-02', endDate: '2026-01-03' }), {
    startDate: '2026-01-02', endDate: '2026-01-03',
    gte: new Date('2026-01-01T16:00:00.000Z'), lt: new Date('2026-01-03T16:00:00.000Z'),
  });
  assert.equal(weeklyPrechargeRange({ startDate: '2026-01-02', endDate: '2026-01-02' }).lt.toISOString(), '2026-01-02T16:00:00.000Z');
  assert.throws(() => weeklyPrechargeRange({ startDate: '2026-01-02' }), /请完整填写/);
  assert.throws(() => weeklyPrechargeRange({ startDate: '2026-01-03', endDate: '2026-01-02' }), /开始日期不能晚于结束日期/);
  assert.throws(() => weeklyPrechargeRange({ startDate: '2026-02-30', endDate: '2026-03-01' }), /日期无效/);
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
    assert.deepEqual(query.where?.createdAt, { gte: week.gte, lt: week.lt });
    assert.equal(query.where?.['startDate' as keyof Prisma.OrderWhereInput], undefined);
    assert.equal(query.where?.['endDate' as keyof Prisma.OrderWhereInput], undefined);
    const selection = query.select?.feeLines;
    assert.ok(selection && typeof selection === 'object');
    assert.equal(selection.where?.isFinal, false);
    assert.ok(!(selection.where?.feeType as Prisma.StringFilter).in?.includes('FINAL_RECEIVABLE'));
    return [settled];
  } }, country: { findMany: async (query: Prisma.CountryFindManyArgs) => {
    assert.deepEqual(query.where?.code, { in: ['DK'] });
    return [{ code: 'DK', chineseName: '丹麦' }];
  } } } as unknown as ConstructorParameters<typeof BillingService>[0], {} as never, {} as never);
  const { rows } = readSheet(await service.exportWeeklyPrecharge({ ...filter, startDate: week.startDate, endDate: week.endDate }));
  assert.equal(rows[0]?.['应收总费用'], 15);
  assert.equal(rows[0]?.['收件人国家(中文)'], '丹麦');

  const empty = new BillingService({ order: { findMany: async () => [] } } as unknown as ConstructorParameters<typeof BillingService>[0], {} as never, {} as never);
  await assert.rejects(empty.exportWeeklyPrecharge(filter), /所选日期范围内没有符合条件/);
});
