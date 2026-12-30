import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import { surchargeNames } from '../pricing/surcharge-rules';
import { reconciliationChargeableWeight } from './reconciliation-weight';

export type CustomerBillFilter = { customerId?: string; startDate?: string; endDate?: string; dateField?: 'ORDER' | 'CONFIRMED'; timeZone?: 'Asia/Shanghai' | 'Europe/Amsterdam' };

export function dayStart(day: string, timeZone: string) {
  const parsed = new Date(`${day}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) throw new BadRequestException('日期无效');
  const target = Date.parse(`${day}T00:00:00Z`);
  let instant = target;
  for (let i = 0; i < 4; i++) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(instant).map(p => [p.type, p.value]));
    const local = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    const delta = target - local;
    if (!delta) return new Date(instant);
    instant += delta;
  }
  throw new BadRequestException('无法解析日期时区');
}

export function customerBillWhere(filter: CustomerBillFilter): Prisma.OrderReconciliationWhereInput {
  if (!filter.customerId && !filter.startDate && !filter.endDate) throw new BadRequestException('请设置日期范围或选择客户');
  if (Boolean(filter.startDate) !== Boolean(filter.endDate)) throw new BadRequestException('请完整填写开始及结束日期');
  const timeZone = filter.timeZone ?? 'Asia/Shanghai';
  if (!['Asia/Shanghai', 'Europe/Amsterdam'].includes(timeZone) || !['ORDER', 'CONFIRMED'].includes(filter.dateField ?? 'ORDER')) throw new BadRequestException('日期口径或时区无效');
  let range: { gte: Date; lt: Date } | undefined;
  if (filter.startDate && filter.endDate) {
    const start = dayStart(filter.startDate, timeZone); dayStart(filter.endDate, timeZone);
    if (filter.startDate > filter.endDate) throw new BadRequestException('开始日期不能晚于结束日期');
    const next = new Date(`${filter.endDate}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
    range = { gte: start, lt: dayStart(next.toISOString().slice(0, 10), timeZone) };
  }
  return { status: 'CONFIRMED', confirmedAt: filter.dateField === 'CONFIRMED' && range ? range : { not: null },
    order: { shipmentStatus: { not: 'CANCELLED' }, feeStatus: 'RECONCILED', ...(filter.customerId ? { customerId: filter.customerId } : {}), ...(range && filter.dateField !== 'CONFIRMED' ? { createdAt: range } : {}) } };
}

const d = (value: any) => new Prisma.Decimal(value ?? 0);
export function timestamp(value: Date | string | null | undefined, timeZone: string) {
  if (!value) return '';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value)).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

export function buildCustomerBill(records: any[], countries: Map<string, string>, filter: CustomerBillFilter) {
  const timeZone = filter.timeZone ?? 'Asia/Shanghai';
  const dynamic = new Set<string>();
  const rows = records.map(record => {
    const order = record.order;
    if (record.status !== 'CONFIRMED' || !record.confirmedAt || order.shipmentStatus === 'CANCELLED' || order.feeStatus !== 'RECONCILED' || record.finalAmount == null) throw new BadRequestException('导出包含未确认或已取消提单');
    const lines = order.feeLines ?? [];
    const confirmed = lines.find((line: any) => line.feeType === 'FINAL_RECEIVABLE' && line.isFinal && line.snapshot?.settlementSnapshotVersion === 1 && line.snapshot.reconciliationId === record.id)?.snapshot;
    const recalculation = confirmed ?? record.recalculations?.[0];
    const quote = recalculation?.quoteSnapshot;
    if (confirmed && (confirmed.quoteSnapshot == null || reconciliationChargeableWeight(confirmed.quoteSnapshot) == null)) throw new BadRequestException('已出账账单的结算快照缺少有效收费重，请核实后导出');
    const extras = new Map<string, Prisma.Decimal>();
    const add = (name: string, amount: any) => { const value = d(amount); if (!value.isZero()) extras.set(name, (extras.get(name) ?? d(0)).plus(value)); };
    let base: Prisma.Decimal | null = null; let fuel: Prisma.Decimal | null = null; let fuelPercent: any = null;
    if (quote?.customerBaseFreight != null) {
      base = d(quote.customerBaseFreight); fuel = d(quote.fuelFee);
      fuelPercent = quote.fuelSurcharge?.percent ?? (fuel.isZero() ? '0' : null);
      add('偏远附加费', quote.remoteFee); add('超重附加费', quote.overweightFee);
      add('挂号费', quote.registrationFee); add('操作费', quote.operationFee);
      for (const item of quote.surchargeItems ?? []) add(surchargeNames[item.code as keyof typeof surchargeNames] ?? item.name ?? '其他附加费', item.price);
    } else {
      const baseTypes = ['SUPPLIER_WEIGHT_FREIGHT', 'SUPPLIER_MINIMUM_BOX_ADJUSTMENT', 'SUPPLIER_MINIMUM_SHIPMENT_ADJUSTMENT', 'SERVICE_PROFIT'];
      const baseLines = lines.filter((line: any) => baseTypes.includes(line.feeType));
      if (baseLines.length) base = baseLines.reduce((sum: Prisma.Decimal, line: any) => sum.plus(line.amount), d(0));
      for (const line of lines) {
        if (line.feeType === 'FUEL') { fuel = d(line.amount); fuelPercent = line.snapshot?.percent ?? (fuel.isZero() ? '0' : null); }
        const names: Record<string, string> = { REMOTE: '偏远附加费', OVERWEIGHT: '超重附加费', SUPPLIER_REGISTRATION_FEE: '挂号费', SUPPLIER_OPERATION_FEE: '操作费' };
        if (names[line.feeType]) add(names[line.feeType], line.amount);
        if (line.feeType.startsWith('SURCHARGE_') && line.feeType !== 'SURCHARGE_RULES') add(surchargeNames[line.snapshot?.code as keyof typeof surchargeNames] ?? line.snapshot?.name ?? '其他附加费', line.amount);
      }
    }
    const total = d(record.finalAmount);
    const partsTotal = [...extras.values()].reduce((sum, value) => sum.plus(value), d(base).plus(d(fuel)));
    add(base == null && fuel == null && extras.size === 0 ? '未分项应收费用' : '应收调整', total.minus(partsTotal));
    for (const name of extras.keys()) dynamic.add(name);
    const boxes = order.boxes ?? [];
    const sum = (values: any[]) => values.reduce((total: Prisma.Decimal, v: any) => total.plus(v), d(0));
    const calculatedWeight = reconciliationChargeableWeight(quote);
    const charged = calculatedWeight != null ? d(calculatedWeight) : order.finalChargeableWeightKg != null ? d(order.finalChargeableWeightKg) : null;
    return { fixed: [order.customer.username, order.orderNo, order.clientReference ?? '', order.carrierTrackingNumber ?? '', order.service.name, order.recipientCountryCode, countries.get(order.recipientCountryCode) ?? '', order.recipientPostcode, boxes.length,
      ...['lengthCm', 'widthCm', 'heightCm'].map(key => boxes.length === 1 ? Number(boxes[0][key]) : boxes.map((box: any) => String(box[key])).join('\n')),
      Number(sum(boxes.map((box: any) => d(box.lengthCm).mul(box.widthCm).mul(box.heightCm))).div(1000000).toFixed(6)),
      Number(d(order.supplierActualWeightKg ?? sum(boxes.map((box: any) => box.weightKg))).toFixed(3)), charged == null ? '' : Number(charged.toFixed(3)), timestamp(order.createdAt, timeZone), '运费', base == null ? '' : Number(base.toFixed(2)), fuelPercent == null ? '' : Number(d(fuelPercent).div(100).toString()), fuel == null ? '' : Number(fuel.toFixed(2))],
      extras, tail: [Number(total.toFixed(2)), timestamp(recalculation?.asOfDate ?? order.createdAt, timeZone), order.currency] };
  });
  const extraHeaders = [...dynamic].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const headers = ['用户', '运单号', '客户参考号', '转单号', '服务类型', '收件人国家代码', '收件人国家', '邮编', '件数', '客户长度', '客户宽度', '客户高度', '体积', '实重', '收费重(KG)', '下单时间', '费用类型', '基础运费', '燃油率', '燃油附加费', ...extraHeaders, '应收总费用', '计费时间', '币种'];
  const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows.map(row => [...row.fixed, ...extraHeaders.map(name => Number((row.extras.get(name) ?? d(0)).toFixed(2))), ...row.tail])]);
  sheet['!cols'] = headers.map(name => ({ wch: ['下单时间', '计费时间'].includes(name) ? 22 : ['运单号', '客户参考号', '转单号', '服务类型'].includes(name) ? 26 : 16 }));
  sheet['!autofilter'] = { ref: sheet['!ref']! };
  for (let row = 1; row <= rows.length; row++) {
    const cell = sheet[XLSX.utils.encode_cell({ r: row, c: 18 })]; if (cell?.t === 'n') cell.z = '0.00%';
    for (const col of [17, 19, ...extraHeaders.map((_, i) => 20 + i), 20 + extraHeaders.length]) { const cell = sheet[XLSX.utils.encode_cell({ r: row, c: col })]; if (cell?.t === 'n') cell.z = '0.00'; }
  }
  const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, sheet, '客户账单');
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ['项目', '说明'], ['筛选口径', `${filter.dateField === 'CONFIRMED' ? '对账确认时间' : '下单时间'}，${timeZone}`], ['日期范围', `${filter.startDate ?? '不限'} 至 ${filter.endDate ?? '不限'}（含结束日）`],
    ['提单范围', '仅已出账且未取消的提单；每票一行。'], ['尺寸和重量', '尺寸 cm，体积 m³，实重与收费重 kg；多件的长宽高按相同箱序逐行列出。收费重及费用优先采用会计确认时保存的重算快照，多箱收费重为各箱计价重量之和。'],
    ['金额口径', '客户应收价，合计以会计确认金额为准。附加费列仅展示本次导出存在的客户收费项目；币种 EUR=欧元，GBP=英镑。'], ['历史数据', '缺少历史分项时列入未分项应收费用；未知燃油率留空。应收调整为确认金额与分项合计之差。'],
  ]), '账单说明');
  return { filename: '客户账单.xlsx', content: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer };
}
