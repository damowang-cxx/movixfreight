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

/** Accounting settlement: invoice amount first, otherwise triggered system cost.
 * Booking prices remain in the pricing snapshot; wallets change only at confirmation. */
export function invoiceSettlement<T extends { total: string; surchargeItems?: any[]; surchargePrice?: string; remoteFee?: string; overweightFee?: string }>(quote: T, rawData: unknown) {
  const bill = fedexFeeBreakdown(rawData);
  if (!bill) {
    if ((rawData as any)?.source === 'fedex-xlsx') throw new BadRequestException('账单费用明细无效，请核实后重算');
    return { ...quote, invoiceSettlementVersion: 2, invoiceSurchargeItems: [] as any[] };
  }
  if (bill.items.some(item => item.category === 'UNKNOWN')) throw new BadRequestException('账单存在待分类费用，请先核实费用名称');
  if (bill.items.some(item => item.amount == null && item.category !== 'SURCHARGE')) throw new BadRequestException('基础运费、燃油或税额的账单金额缺失，请核实');
  const pricing = (quote as any).invoiceSettlementPricing ?? {
    total: quote.total, surchargeItems: quote.surchargeItems ?? [], surchargePrice: quote.surchargePrice ?? (quote.surchargeItems ?? []).reduce((sum, item) => sum.plus(item.price), new Prisma.Decimal(0)).toFixed(2),
    remoteFee: quote.remoteFee ?? '0.00', overweightFee: quote.overweightFee ?? '0.00',
  };
  const system: any[] = pricing.surchargeItems;
  const groups = new Map<string, { code: string; name: string; amount: Prisma.Decimal; missing: number; known: number; labels: string[] }>();
  for (const item of bill.items.filter(item => item.category === 'SURCHARGE')) {
    const code = item.code!;
    const group = groups.get(code) ?? { code, name: item.name, amount: new Prisma.Decimal(0), missing: 0, known: 0, labels: [] };
    if (item.amount == null) group.missing++;
    else { group.amount = group.amount.plus(item.amount); group.known++; }
    group.labels.push(item.label); groups.set(code, group);
  }
  const codes = new Set([...system.map(item => item.code), ...groups.keys()]);
  const remoteCodes = [...groups.keys()].filter(code => /^ODA_[BC]$/.test(code));
  const surchargeItems = [...codes].map(code => {
    const existing = system.filter(item => item.code === code);
    const group = groups.get(code);
    if (group?.missing && group.known) throw new BadRequestException(`${group.name}同时存在已列和缺失金额，请会计核实，不能推算合计`);
    const systemCost = existing.length ? existing.reduce((sum, item) => {
      if (item.cost == null) throw new BadRequestException(`${item.name ?? code}缺少系统成本，请核实`);
      return sum.plus(item.cost);
    }, new Prisma.Decimal(0)) : /^ODA_[BC]$/.test(code) && remoteCodes.length === 1 && new Prisma.Decimal(pricing.remoteFee).gt(0) ? new Prisma.Decimal(pricing.remoteFee)
      : code === 'AHS_WEIGHT' && new Prisma.Decimal(pricing.overweightFee).gt(0) ? new Prisma.Decimal(pricing.overweightFee) : null;
    const invoiceAmount = group?.known ? group.amount : null;
    if (invoiceAmount == null && systemCost == null) throw new BadRequestException(`${group?.name ?? code}账单未列金额且无可用系统成本，请会计核实`);
    const price = (invoiceAmount ?? systemCost!).toFixed(2);
    return { ...(existing[0] ?? { code, name: group!.name, quantity: 1, unit: 'PER_SHIPMENT', matchedBoxes: [], formula: '账单后补费用，会计确认后结算' }),
      cost: systemCost?.toFixed(2) ?? price, price, systemCost: systemCost?.toFixed(2) ?? null,
      systemPrice: existing.length ? existing.reduce((sum, item) => sum.plus(item.price), new Prisma.Decimal(0)).toFixed(2) : null,
      matchedBoxes: [...new Set(existing.flatMap(item => item.matchedBoxes ?? []))],
      source: invoiceAmount != null ? 'INVOICE' : 'SYSTEM_COST', labels: group?.labels ?? [],
      supplierAmount: invoiceAmount?.toFixed(2) ?? null,
    };
  });
  const invoiceSurchargeItems = surchargeItems.filter(item => groups.has(item.code)).map(item => ({ code: item.code, name: item.name, supplierAmount: item.supplierAmount, customerAmount: item.price, source: item.source, labels: item.labels }));
  const surchargePrice = surchargeItems.reduce((sum, item) => sum.plus(item.price), new Prisma.Decimal(0));
  const removedRemote = remoteCodes.length ? new Prisma.Decimal(pricing.remoteFee) : new Prisma.Decimal(0);
  const removedOverweight = codes.has('AHS_WEIGHT') ? new Prisma.Decimal(pricing.overweightFee) : new Prisma.Decimal(0);
  const total = new Prisma.Decimal(pricing.total).minus(pricing.surchargePrice).minus(removedRemote).minus(removedOverweight).plus(surchargePrice);
  const supplement = surchargeItems.filter(item => item.source === 'INVOICE' && !system.some(original => original.code === item.code)).reduce((sum, item) => sum.plus(item.price), new Prisma.Decimal(0));
  return { ...quote, invoiceSettlementVersion: 2, invoiceSettlementPricing: pricing, invoiceSurchargeItems,
    invoiceSurchargeSupplement: supplement.toFixed(2), invoiceSettlementAdjustment: total.minus(pricing.total).toFixed(2),
    remoteFee: new Prisma.Decimal(pricing.remoteFee).minus(removedRemote).toFixed(2), overweightFee: new Prisma.Decimal(pricing.overweightFee).minus(removedOverweight).toFixed(2),
    surchargeItems, surchargePrice: surchargePrice.toFixed(2), total: total.toFixed(2) };
}
