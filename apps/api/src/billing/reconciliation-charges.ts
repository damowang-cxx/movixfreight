import { Prisma, ReconciliationStatus, type OrderReconciliation } from '@prisma/client';
import { surchargeNames } from '../pricing/surcharge-rules';
import { orderPrechargeBreakdown, type OrderPrecharge } from './order-precharge-breakdown';

type Charge = { name: string; amount: Prisma.Decimal; rate?: string };
type Settlement = Pick<OrderReconciliation, 'status' | 'prechargedAmount' | 'finalAmount' | 'differenceAmount'>;
type PricingQuote = {
  total?: string;
  customerBaseFreight?: string;
  fuelFee?: string;
  fuelSurcharge?: { percent?: string };
  remoteFee?: string;
  overweightFee?: string;
  registrationFee?: string;
  operationFee?: string;
  surchargeItems?: Array<{ code: string; name?: string; price: string }>;
};

const zero = new Prisma.Decimal(0);

function addDifference(charges: Charge[], total: Prisma.Decimal, name: string) {
  const difference = charges.reduce((remaining, charge) => remaining.minus(charge.amount), total);
  if (!difference.isZero()) charges.push({ name, amount: difference });
}

function serializeCharges(charges: Charge[], total: Prisma.Decimal | null) {
  return { total: total?.toFixed(2) ?? null, items: charges.map(charge => ({ ...charge, amount: charge.amount.toFixed(2) })) };
}

function quoteCharges(quote: PricingQuote | null) {
  const charges: Charge[] = [];
  if (quote?.customerBaseFreight != null) charges.push({ name: '基础运费（含利润）', amount: new Prisma.Decimal(quote.customerBaseFreight) });
  if (quote?.fuelFee != null) charges.push({ name: '燃油附加费', amount: new Prisma.Decimal(quote.fuelFee), rate: quote.fuelSurcharge?.percent });
  const fees = new Map<string, Prisma.Decimal>();
  const addFee = (name: string, amount: string | undefined) => {
    if (amount != null) fees.set(name, (fees.get(name) ?? zero).plus(amount));
  };
  addFee('偏远附加费', quote?.remoteFee);
  addFee(surchargeNames.AHS_WEIGHT, quote?.overweightFee);
  addFee('挂号费', quote?.registrationFee);
  addFee('操作费', quote?.operationFee);
  for (const fee of quote?.surchargeItems ?? []) {
    addFee(surchargeNames[fee.code as keyof typeof surchargeNames] ?? fee.name ?? fee.code, fee.price);
  }
  for (const [name, amount] of fees) if (!amount.isZero()) charges.push({ name, amount });
  return charges;
}

export function reconciliationCharges(order: OrderPrecharge, snapshot: unknown, reconciliation: Settlement | null) {
  const quote = snapshot as PricingQuote | null;
  const confirmed = reconciliation?.status === ReconciliationStatus.CONFIRMED ? reconciliation : null;
  const quotedTotal = quote?.total == null ? null : new Prisma.Decimal(quote.total);
  const receivable = confirmed?.finalAmount ?? quotedTotal;
  const dueCharges = receivable == null ? [] : quoteCharges(quote);
  if (quotedTotal != null) addDifference(dueCharges, quotedTotal, '未分项应扣金额');
  if (receivable != null) addDifference(dueCharges, receivable, quotedTotal == null ? '未分项应扣金额' : '会计确认调整');

  const original = orderPrechargeBreakdown(order);
  const paidCharges: Charge[] = [];
  if (original.base != null) paidCharges.push({ name: '预扣基础运费（含利润）', amount: original.base });
  if (original.fuel != null) paidCharges.push({ name: '预扣燃油附加费', amount: original.fuel, rate: original.fuelRate });
  for (const { name, amount } of original.fees) if (!amount.isZero()) paidCharges.push({ name: `预扣${name}`, amount });
  if (paidCharges.length === 0) paidCharges.push({ name: '下单预扣', amount: original.total });
  else addDifference(paidCharges, original.total, original.note === '分项缺失' ? '未分项预扣金额' : '预扣分项差额');

  // Confirmation writes the settlement difference and the balance transaction together.
  // Reopening reverses that transaction and clears the confirmed amounts.
  const adjustment = confirmed?.differenceAmount ?? confirmed?.finalAmount?.minus(confirmed.prechargedAmount) ?? zero;
  if (!adjustment.isZero()) paidCharges.push({ name: adjustment.gt(0) ? '对账补扣' : '对账退款', amount: adjustment });
  return {
    receivable: serializeCharges(dueCharges, receivable),
    deducted: serializeCharges(paidCharges, original.total.plus(adjustment)),
  };
}
