import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { fedexFeeBreakdown } from './fedex-fees';

export function baseFreightReview(rawData: unknown, invoiceCurrency: string | null | undefined, quote: any) {
  const bill = fedexFeeBreakdown(rawData);
  if (!bill) return { anomaly: (rawData as any)?.source === 'fedex-xlsx', difference: null, reason: '缺少可核对的账单基础运费' };
  if (!bill.items.some(item => item.category === 'BASE')) return { anomaly: true, difference: null, reason: '账单缺少基础运费分项' };
  if (quote?.supplierBaseFreight == null || invoiceCurrency !== quote.currency) return { anomaly: true, difference: null, reason: '系统基础成本无法核对或币种不一致' };
  const difference = new Prisma.Decimal(bill.baseFreight).minus(quote.supplierBaseFreight).toFixed(2);
  return { anomaly: difference !== '0.00', difference, reason: difference === '0.00' ? null : '账单折后基础运费与系统基础成本不一致' };
}

/** Bill-only charges are proposed here; wallets are changed only by finance confirmation. */
export function invoiceSettlement<T extends { total: string; surchargeItems?: any[]; surchargePrice?: string; remoteFee?: string }>(quote: T, rawData: unknown) {
  const bill = fedexFeeBreakdown(rawData);
  if (!bill) return { ...quote, invoiceSettlementVersion: 1, invoiceSurchargeItems: [] as any[] };
  if (bill.items.some(item => item.category === 'UNKNOWN')) throw new BadRequestException('账单存在待分类费用，请先核实费用名称');
  const system = quote.surchargeItems ?? [];
  const groups = new Map<string, { code: string; name: string; cost: Prisma.Decimal; labels: string[] }>();
  for (const item of bill.items.filter(item => item.category === 'SURCHARGE')) {
    const code = item.code!;
    const group = groups.get(code) ?? { code, name: item.name, cost: new Prisma.Decimal(0), labels: [] };
    group.cost = group.cost.plus(item.amount); group.labels.push(item.label); groups.set(code, group);
  }
  const additions: any[] = [];
  const invoiceSurchargeItems = [...groups.values()].map(group => {
    const existing = system.filter(item => item.code === group.code);
    const remoteCovered = /^ODA_[BC]$/.test(group.code) && new Prisma.Decimal(quote.remoteFee ?? 0).gt(0);
    const covered = existing.length > 0 || remoteCovered;
    const price = covered ? existing.reduce((sum, item) => sum.plus(item.price), new Prisma.Decimal(remoteCovered ? quote.remoteFee! : 0)).toFixed(2) : group.cost.toFixed(2);
    if (!covered && !group.cost.isZero()) additions.push({ code: group.code, name: group.name, cost: group.cost.toFixed(2), price, quantity: 1, unit: 'PER_SHIPMENT', unitCost: group.cost.toFixed(2), unitPrice: price, matchedBoxes: [], formula: '账单后补费用，会计确认后结算', source: 'INVOICE', labels: group.labels });
    return { code: group.code, name: group.name, supplierAmount: group.cost.toFixed(2), customerAmount: price, source: covered ? 'SYSTEM' : 'INVOICE', labels: group.labels };
  });
  const supplement = additions.reduce((sum, item) => sum.plus(item.price), new Prisma.Decimal(0));
  return { ...quote, invoiceSettlementVersion: 1, invoiceSurchargeItems, invoiceSurchargeSupplement: supplement.toFixed(2),
    surchargeItems: [...system, ...additions], surchargePrice: new Prisma.Decimal(quote.surchargePrice ?? 0).plus(supplement).toFixed(2), total: new Prisma.Decimal(quote.total).plus(supplement).toFixed(2) };
}
