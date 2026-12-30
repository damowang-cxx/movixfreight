import { ChannelEnvironment, FeeStatus, Prisma, ShipmentStatus, type Currency } from '@prisma/client';
import * as XLSX from 'xlsx';
import { dayStart, timestamp } from './customer-bill-export';
import { orderPrechargeBreakdown, orderPrechargeFeeSelect, orderPrechargeFeeWhere } from './order-precharge-breakdown';
import { reconciliationChargeableWeight } from './reconciliation-weight';

export type WeeklyPrechargeFilter = { customerId: string; currency: Currency };

const timeZone = 'Asia/Shanghai';

export const weeklyPrechargeSelect = {
  orderNo: true,
  carrierTrackingNumber: true,
  clientReference: true,
  createdAt: true,
  currency: true,
  estimatedChargeableKg: true,
  prechargedAmount: true,
  customer: { select: { username: true, customerNo: true } },
  service: { select: { name: true } },
  feeLines: { where: orderPrechargeFeeWhere, select: orderPrechargeFeeSelect },
} satisfies Prisma.OrderSelect;

export type WeeklyPrechargeOrder = Prisma.OrderGetPayload<{ select: typeof weeklyPrechargeSelect }>;

export function previousShanghaiWeek(now = new Date()) {
  const localDate = timestamp(now, timeZone).slice(0, 10);
  const monday = new Date(`${localDate}T00:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const nextMonday = monday.toISOString().slice(0, 10);
  monday.setUTCDate(monday.getUTCDate() - 1);
  const endDate = monday.toISOString().slice(0, 10);
  monday.setUTCDate(monday.getUTCDate() - 6);
  const startDate = monday.toISOString().slice(0, 10);
  return { startDate, endDate, gte: dayStart(startDate, timeZone), lt: dayStart(nextMonday, timeZone) };
}

type Week = ReturnType<typeof previousShanghaiWeek>;

export function weeklyPrechargeWhere(filter: WeeklyPrechargeFilter, week: Week): Prisma.OrderWhereInput {
  const environment = ChannelEnvironment.PRODUCTION;
  return {
    ...filter,
    createdAt: { gte: week.gte, lt: week.lt },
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

export function buildWeeklyPrecharge(orders: [WeeklyPrechargeOrder, ...WeeklyPrechargeOrder[]], week: Week) {
  const details = orders.map(order => {
    const precharge = orderPrechargeBreakdown(order);
    const weight = reconciliationChargeableWeight(precharge.weightSnapshot) ?? order.estimatedChargeableKg.toFixed(3);
    return { order, ...precharge, weight };
  });
  const feeColumns = details[0]!.fees.flatMap((fee, index) => details.some(row => !row.fees[index]!.amount.isZero()) ? [{ name: fee.name, index }] : []);
  const showNotes = details.some(row => row.note);
  const headers = ['系统运单号', '承运商运单号', '客户参考号', '下单时间', '服务类型', '预估收费重（kg）', '基础运费', '燃油附加费', ...feeColumns.map(fee => fee.name), '币种', '已预扣合计'];
  const totalColumn = headers.length - 1;
  if (showNotes) headers.push('费用分项说明');
  const rows = details.map(({ order, base, fuel, fees, total, weight, note }) => [
    order.orderNo, order.carrierTrackingNumber, order.clientReference, timestamp(order.createdAt, timeZone), order.service.name,
    Number(weight), base?.toNumber(), fuel?.toNumber(), ...feeColumns.map(({ index }) => {
      const amount = fees[index]!.amount;
      return amount.isZero() ? undefined : amount.toNumber();
    }),
    order.currency, total.toNumber(), ...(showNotes ? [note || undefined] : []),
  ]);
  const first = orders[0];
  const total = details.reduce((sum, row) => sum.plus(row.total), zero);
  const footer: (string | number | undefined)[] = [`合计 ${details.length} 票`];
  footer[totalColumn - 1] = first.currency;
  footer[totalColumn] = total.toNumber();
  const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows, footer]);
  sheet['!cols'] = headers.map((_, index) => ({ wch: index < 5 || index > totalColumn ? 23 : 16 }));
  sheet['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: headers.length - 1 } }) };
  for (let row = 1; row <= rows.length + 1; row++) {
    for (let col = 5; col <= totalColumn; col++) {
      const cell = sheet[XLSX.utils.encode_cell({ r: row, c: col })];
      if (cell?.t === 'n') cell.z = col === 5 ? '0.000' : '0.00';
    }
  }

  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, '周预结算单');
  const notes = XLSX.utils.aoa_to_sheet([
    ['客户', first.customer.username],
    ['账单周期', `${week.startDate} 至 ${week.endDate}（北京时间，按下单时间）`],
    ['金额口径', '各项金额取自下单时的原始预扣记录，合计为已从余额预扣的金额。'],
    ['收费重', '取下单时用于预扣计价的重量，多箱按箱汇总。历史计价重量缺失时使用原预估收费重。'],
  ]);
  notes['!cols'] = [{ wch: 16 }, { wch: 82 }];
  XLSX.utils.book_append_sheet(book, notes, '账单说明');
  const customerNo = first.customer.customerNo.replace(/[^A-Za-z0-9_-]/g, '_');
  return {
    filename: `周预结算单-${customerNo}-${first.currency}-${week.startDate}至${week.endDate}.xlsx`,
    content: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer,
  };
}
