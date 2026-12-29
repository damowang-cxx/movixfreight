import { Prisma } from '@prisma/client';

type Fee = { label: string; amount: string | null; isTax?: boolean; labelColumn?: string; amountColumn?: string; lineNo?: number };
type Category = 'BASE' | 'FUEL' | 'SURCHARGE' | 'TAX' | 'UNKNOWN';
type FeeMapping = { category: Category; name: string; code?: string };

function normalizeLabel(label: string) {
  return label.trim().toLowerCase().replace(/[‘’]/g, "'").replace(/[–—−‐‑]/g, '-').replace(/\s+/g, ' ').replace(/\s*-\s*/g, '-').replace(/\s*\/\s*/g, '/');
}

const surchargeTypes = [
  { code: 'DECLARED_VALUE', name: '申报价值附加费', aliases: ['Kosten voor aangegeven vervoerswaarde', 'Declared Value Charge'] },
  { code: 'OVERSIZE', name: '超大尺寸附加费', aliases: ['Oversize kosten', 'Oversize Charge'] },
  { code: 'AHS_WEIGHT', name: '超重附加费', aliases: ['Bijkomende toeslagen – afwijkend gewicht', "Add'l Handling-Weight"] },
  { code: 'AHS_DIMENSION', name: '超标尺寸附加费', aliases: ['Bijkomende toeslagen – afwijkende afmetingen', "Add'l Handling-Dimension"] },
  { code: 'ADDRESS_CORRECTION', name: '地址更正费', aliases: ['Adrescorrectie', 'Address Correction'] },
  { code: 'AHS_PACKAGING', name: '非标准包装附加费', aliases: ['Aanvullende verwerkingskosten - pakket', "Add'l Handling-Packaging"] },
  { code: 'ODA_B', name: '偏远派送费（Tier B）', aliases: ['Buiten het afleveringsgebied Tier B', 'Out of Delivery Area Tier B', 'Buiten het afleveringsgebied Tier B/Out of Delivery Area Tier B'] },
  { code: 'ODA_C', name: '偏远派送费（Tier C）', aliases: ['Buiten het afleveringsgebied Tier C', 'Out of Delivery Area Tier C', 'Buiten het afleveringsgebied Tier C/Out of Delivery Area Tier C'] },
  { code: 'INBOUND_PROCESSING', name: '入站处理费', aliases: ['Verwerkingskosten voor inkomende zendingen'] },
  { code: 'DEMAND', name: '旺季附加费', aliases: ['Demand Surcharge'] },
  { code: 'DEMAND_AHS', name: '旺季额外处理附加费', aliases: ['Toeslag bij grote vraag - AHS', "Demand-Add'l Handling", "Toeslag bij grote vraag - AHS/Demand-Add'l Handling"] },
  { code: 'DEMAND_OVERSIZE', name: '旺季超大尺寸附加费', aliases: ['Demand-Oversize'] },
  { code: 'THIRD_PARTY_BILLING', name: '第三方付款附加费', aliases: ['Third Party Billing'] },
  { code: 'INBOUND_PACKAGE', name: '入库费（按包裹）', aliases: ['Inbound per package'] },
  { code: 'STORAGE', name: '仓储费（按包裹/天）', aliases: ['Storage per package per day'] },
  { code: 'LABELING', name: '重贴标签费', aliases: ['Labeling per package'] },
  { code: 'OUTBOUND_PACKAGE', name: '出库费（按包裹）', aliases: ['Outbound per package'] },
  { code: 'DESTRUCTION', name: '销毁费', aliases: ['Destroying per pakket', 'Destroying per package'] },
];

const names = new Map<string, FeeMapping>([
  ['transportkosten', { category: 'BASE', name: '标准运费' }],
  ['transportation', { category: 'BASE', name: '标准运费' }],
  ['transportation charge', { category: 'BASE', name: '标准运费' }],
  ['korting', { category: 'BASE', name: '运费折扣' }],
  ['discount', { category: 'BASE', name: '运费折扣' }],
  ['brandstoftoeslag', { category: 'FUEL', name: '燃油附加费' }],
  ['fuel surcharge', { category: 'FUEL', name: '燃油附加费' }],
  ...surchargeTypes.flatMap(({ code, name, aliases }) => aliases.map((alias) =>
    [normalizeLabel(alias), { category: 'SURCHARGE' as const, code, name }] as const)),
]);
const taxLabel = /\b(?:BTW|VAT|TVA|MwSt|IVA|GST|HST|USt|tax)\b/i;

export function summarizeFedExFees(fees: Fee[]) {
  const totals = {
    BASE: new Prisma.Decimal(0), FUEL: new Prisma.Decimal(0), SURCHARGE: new Prisma.Decimal(0),
    TAX: new Prisma.Decimal(0), UNKNOWN: new Prisma.Decimal(0),
  };
  const items = fees.map((fee) => {
    const normalized = normalizeLabel(fee.label);
    const mapped: FeeMapping = fee.isTax === true || taxLabel.test(fee.label)
      ? { category: 'TAX' as const, name: '税额（仅留档）' }
      : names.get(normalized) ?? { category: 'UNKNOWN' as const, name: '待分类费用' };
    const amount = fee.amount == null || fee.amount === '' ? null : new Prisma.Decimal(fee.amount);
    if (amount != null) totals[mapped.category] = totals[mapped.category].plus(amount);
    return { ...fee, ...mapped, amount: amount?.toFixed(2) ?? null };
  });
  return {
    baseFreight: totals.BASE.toFixed(2),
    fuel: totals.FUEL.toFixed(2),
    surcharges: totals.SURCHARGE.toFixed(2),
    unclassified: totals.UNKNOWN.toFixed(2),
    total: totals.BASE.plus(totals.FUEL).plus(totals.SURCHARGE).plus(totals.UNKNOWN).toFixed(2),
    excludedTax: totals.TAX.toFixed(2),
    hasMissingAmounts: items.some(item => item.amount == null),
    items,
  };
}

export function fedexFeeBreakdown(rawData: unknown) {
  const data = rawData as { source?: string; fees?: Fee[] } | null;
  if (data?.source !== 'fedex-xlsx' || !Array.isArray(data.fees)) return null;
  if (data.fees.some((fee) => !fee || typeof fee.label !== 'string' || (fee.amount != null && fee.amount !== '' && !/^[+-]?\d+(\.\d{1,2})?$/.test(String(fee.amount))))) return null;
  return summarizeFedExFees(data.fees);
}
