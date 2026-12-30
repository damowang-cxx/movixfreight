import { BadRequestException } from '@nestjs/common';
import { ChannelEnvironment, FeeStatus, Prisma, ShipmentStatus, type Currency } from '@prisma/client';
import * as XLSX from 'xlsx';
import { dayStart, timestamp } from './customer-bill-export';
import { orderPrechargeBreakdown, orderPrechargeFeeSelect, orderPrechargeFeeWhere } from './order-precharge-breakdown';
import { reconciliationChargeableWeight } from './reconciliation-weight';

export type WeeklyPrechargeFilter = { customerId: string; currency: Currency; startDate?: string; endDate?: string };
type DateRange = { startDate: string; endDate: string; gte: Date; lt: Date };

const timeZone = 'Asia/Shanghai';

export const weeklyPrechargeSelect = {
  orderNo: true,
  carrierTrackingNumber: true,
  clientReference: true,
  recipientCountryCode: true,
  createdAt: true,
  currency: true,
  estimatedChargeableKg: true,
  prechargedAmount: true,
  customer: { select: { username: true, customerNo: true } },
  service: { select: { name: true } },
  boxes: { orderBy: { boxNo: 'asc' }, select: { weightKg: true, lengthCm: true, widthCm: true, heightCm: true } },
  feeLines: { where: orderPrechargeFeeWhere, select: orderPrechargeFeeSelect },
} satisfies Prisma.OrderSelect;

export type WeeklyPrechargeOrder = Prisma.OrderGetPayload<{ select: typeof weeklyPrechargeSelect }>;

export function previousShanghaiWeek(now = new Date()): DateRange {
  const localDate = timestamp(now, timeZone).slice(0, 10);
  const monday = new Date(`${localDate}T00:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  monday.setUTCDate(monday.getUTCDate() - 1);
  const endDate = monday.toISOString().slice(0, 10);
  monday.setUTCDate(monday.getUTCDate() - 6);
  const startDate = monday.toISOString().slice(0, 10);
  return shanghaiDateRange(startDate, endDate);
}

function shanghaiDateRange(startDate: string, endDate: string): DateRange {
  const gte = dayStart(startDate, timeZone);
  const lastDay = dayStart(endDate, timeZone);
  if (gte > lastDay) throw new BadRequestException('开始日期不能晚于结束日期');
  const nextDay = new Date(`${endDate}T00:00:00Z`);
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  return { startDate, endDate, gte, lt: dayStart(nextDay.toISOString().slice(0, 10), timeZone) };
}

export function weeklyPrechargeRange({ startDate, endDate }: Pick<WeeklyPrechargeFilter, 'startDate' | 'endDate'>): DateRange {
  if (startDate === undefined && endDate === undefined) return previousShanghaiWeek();
  if (!startDate || !endDate) throw new BadRequestException('请完整填写开始日期和结束日期');
  return shanghaiDateRange(startDate, endDate);
}

export function weeklyPrechargeWhere({ customerId, currency }: WeeklyPrechargeFilter, range: DateRange): Prisma.OrderWhereInput {
  const environment = ChannelEnvironment.PRODUCTION;
  return {
    customerId,
    currency,
    createdAt: { gte: range.gte, lt: range.lt },
    isTest: false,
    carrierTrackingNumber: { not: null },
    NOT: { carrierTrackingNumber: '' },
    shipmentStatus: { in: [ShipmentStatus.GENERATED, ShipmentStatus.RECEIVED, ShipmentStatus.RETURNED] },
    feeStatus: { not: FeeStatus.REFUNDED },
    OR: [
      { supplierRouteSnapshot: { path: ['environment'], equals: environment } },
      {
        supplierRouteSnapshot: { path: ['environment'], equals: Prisma.AnyNull },
        OR: [{ supplierRoute: { supplier: { environment } } }, { supplierRouteId: null, service: { supplier: { environment } } }],
      },
    ],
  };
}

const zero = new Prisma.Decimal(0);

function boxDetails(boxes: WeeklyPrechargeOrder['boxes']) {
  if (!boxes.length) return [];
  const weight = boxes.reduce((sum, box) => sum.plus(box.weightKg), zero);
  const volume = boxes.reduce((sum, box) => sum.plus(box.lengthCm.mul(box.widthCm).mul(box.heightCm)), zero).div(1_000_000);
  const dimensions = (['lengthCm', 'widthCm', 'heightCm'] as const).map(key =>
    boxes.length === 1 ? boxes[0]![key].toNumber() : boxes.map(box => box[key].toString()).join(' / '),
  );
  return [weight.toNumber(), volume.toNumber(), ...dimensions];
}

function percentageFormat(value: number) {
  const fraction = (value * 100).toFixed(4).split('.')[1]!.replace(/0+$/, '');
  return fraction ? `0.${'0'.repeat(fraction.length)}%` : '0%';
}

type ExportColumn = { title: string; width: number; format?: string | ((value: number) => string) };
const fixedColumns: ExportColumn[] = [
  { title: '用户', width: 20 },
  { title: '系统运单号', width: 26 },
  { title: '承运商运单号', width: 22 },
  { title: '客户参考号', width: 20 },
  { title: '服务类型', width: 23 },
  { title: '收件人国家', width: 14 },
  { title: '收件人国家(中文)', width: 19 },
  { title: '实重', width: 13 },
  { title: '体积(m³)', width: 15, format: '0.0#####' },
  { title: '客户长度(CM)', width: 21 },
  { title: '客户宽度(CM)', width: 21 },
  { title: '客户高度(CM)', width: 21 },
  { title: '预估收费重(KG)', width: 20 },
  { title: '基础运费', width: 14, format: '0.00' },
  { title: '燃油附加费', width: 15, format: '0.00' },
  { title: '燃油费率', width: 14, format: percentageFormat },
];

export function buildWeeklyPrecharge(
  orders: [WeeklyPrechargeOrder, ...WeeklyPrechargeOrder[]],
  range: DateRange,
  countries: ReadonlyMap<string, string>,
) {
  const details = orders.map(order => {
    const precharge = orderPrechargeBreakdown(order);
    const weight = reconciliationChargeableWeight(precharge.weightSnapshot) ?? order.estimatedChargeableKg.toFixed(3);
    return { order, ...precharge, weight };
  });
  const feeColumns = details[0]!.fees.flatMap((fee, index) => details.some(row => !row.fees[index]!.amount.isZero()) ? [{ name: fee.name, index }] : []);
  const columns: ExportColumn[] = [
    ...fixedColumns,
    ...feeColumns.map(fee => ({ title: fee.name, width: Math.max(16, fee.name.length * 2 + 2), format: '0.00' })),
    { title: '币种', width: 10 },
    { title: '应收总费用', width: 17, format: '0.00' },
    { title: '下单时间', width: 23 },
  ];
  const totalColumn = columns.length - 2;
  const rows = details.map(({ order, base, fuel, fuelRate, fees, total, weight }) => {
    const [actual, volume, length, width, height] = boxDetails(order.boxes);
    const percent = fuelRate == null || String(fuelRate).trim() === '' ? NaN : Number(fuelRate);
    return [
      order.customer.username, order.orderNo, order.carrierTrackingNumber, order.clientReference, order.service.name,
      order.recipientCountryCode, countries.get(order.recipientCountryCode),
      actual, volume, length, width, height,
      Number(weight), base?.toNumber(), fuel?.toNumber(), Number.isFinite(percent) ? percent / 100 : undefined,
      ...feeColumns.map(({ index }) => {
        const amount = fees[index]!.amount;
        return amount.isZero() ? undefined : amount.toNumber();
      }),
      order.currency, total.toNumber(), timestamp(order.createdAt, timeZone),
    ];
  });
  const first = orders[0];
  const total = details.reduce((sum, row) => sum.plus(row.total), zero);
  const footer: (string | number | undefined)[] = [undefined, `合计 ${details.length} 票`];
  footer[totalColumn - 1] = first.currency;
  footer[totalColumn] = total.toNumber();
  const sheet = XLSX.utils.aoa_to_sheet([columns.map(column => column.title), ...rows, footer]);
  sheet['!cols'] = columns.map(column => ({ wch: column.width }));
  sheet['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: columns.length - 1 } }) };
  columns.forEach(({ format }, col) => {
    if (!format) return;
    for (let row = 1; row <= rows.length + 1; row++) {
      const cell = sheet[XLSX.utils.encode_cell({ r: row, c: col })];
      if (cell?.t === 'n' && typeof cell.v === 'number') cell.z = typeof format === 'function' ? format(cell.v) : format;
    }
  });

  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, '周预结算单');
  const missingDetails = details.filter(row => row.note);
  const notes = XLSX.utils.aoa_to_sheet([
    ['客户', first.customer.username],
    ['账单周期', `${range.startDate} 至 ${range.endDate}（北京时间，按下单时间，含首尾日期）`],
    ['金额口径', '应收总费用为下单时已从余额预扣的原始金额。'],
    ['收费重', '取下单时用于预扣计价的重量，多箱按箱汇总。历史计价重量缺失时使用原预估收费重。'],
    ['重量和尺寸', '实重（kg）和体积为客户下单录入的逐箱数据汇总。多箱的长、宽、高按同一箱序以 / 分隔。'],
    ['历史数据', '缺少的分项、燃油费率或箱货数据留空。'],
    ...(missingDetails.length ? [[], ['系统运单号', '费用分项说明'], ...missingDetails.map(row => [row.order.orderNo, row.note])] : []),
  ]);
  notes['!cols'] = [{ wch: 26 }, { wch: 90 }];
  XLSX.utils.book_append_sheet(book, notes, '账单说明');
  const customerNo = first.customer.customerNo.replace(/[^A-Za-z0-9_-]/g, '_');
  return {
    filename: `周预结算单-${customerNo}-${first.currency}-${range.startDate}至${range.endDate}.xlsx`,
    content: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer,
  };
}
