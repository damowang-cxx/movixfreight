import { Prisma, type Currency } from '@prisma/client';
import { surchargeNames } from '../pricing/surcharge-rules';

const baseTypes = ['SUPPLIER_WEIGHT_FREIGHT', 'SUPPLIER_MINIMUM_BOX_ADJUSTMENT', 'SUPPLIER_MINIMUM_SHIPMENT_ADJUSTMENT', 'SERVICE_PROFIT'];
const additionalFees = [
  { name: surchargeNames.OVERSIZE, types: ['SURCHARGE_OVERSIZE'] },
  { name: surchargeNames.AHS_WEIGHT, types: ['SURCHARGE_AHS_WEIGHT', 'OVERWEIGHT'] },
  { name: surchargeNames.AHS_DIMENSION, types: ['SURCHARGE_AHS_DIMENSION'] },
  { name: '偏远附加费', types: ['REMOTE'] },
  { name: '挂号费', types: ['SUPPLIER_REGISTRATION_FEE'] },
  { name: '操作费', types: ['SUPPLIER_OPERATION_FEE'] },
];
const requiredSnapshotTypes = [...baseTypes, 'FUEL', 'REMOTE', 'OVERWEIGHT', 'SUPPLIER_REGISTRATION_FEE', 'SUPPLIER_OPERATION_FEE'];
const feeTypes = [...new Set([...requiredSnapshotTypes, ...additionalFees.flatMap(fee => fee.types)])];

export const orderPrechargeFeeWhere = { isFinal: false, feeType: { in: feeTypes } } satisfies Prisma.OrderFeeLineWhereInput;
export const orderPrechargeFeeSelect = { feeType: true, amount: true, currency: true, snapshot: true } satisfies Prisma.OrderFeeLineSelect;

type FeeLine = Prisma.OrderFeeLineGetPayload<{ select: typeof orderPrechargeFeeSelect }>;
export type OrderPrecharge = { currency: Currency; prechargedAmount: Prisma.Decimal; feeLines: FeeLine[] };

export function orderPrechargeBreakdown(order: OrderPrecharge) {
  const zero = new Prisma.Decimal(0);
  const amounts = new Map<string, Prisma.Decimal>();
  const original = order.feeLines.filter(line => line.currency === order.currency);
  for (const line of original) {
    amounts.set(line.feeType, (amounts.get(line.feeType) ?? zero).plus(line.amount));
  }
  const sum = (types: string[]) => types.reduce((total, type) => total.plus(amounts.get(type) ?? zero), zero);
  const fuel = amounts.get('FUEL');
  const fees = additionalFees.map(fee => ({ name: fee.name, amount: sum(fee.types) }));
  let base = amounts.has('SUPPLIER_WEIGHT_FREIGHT') && amounts.has('SERVICE_PROFIT') ? sum(baseTypes) : undefined;
  const total = order.prechargedAmount;
  const feeTotal = fees.reduce((subtotal, fee) => subtotal.plus(fee.amount), zero);
  const difference = total.minus(base ?? zero).minus(fuel ?? zero).minus(feeTotal);
  // Base components are rounded separately for storage. With a complete snapshot,
  // a one-cent difference can be recovered from the original amount charged.
  if (base && difference.abs().lte('0.01') && requiredSnapshotTypes.every(type => amounts.has(type))) {
    base = base.plus(difference);
  }
  const note = base == null || fuel == null || original.length !== order.feeLines.length
    ? '分项缺失'
    : base.plus(fuel).plus(feeTotal).eq(total) ? '' : '分项与预扣合计不符';
  return {
    base, fuel, fees, total, note,
    fuelRate: (original.find(line => line.feeType === 'FUEL')?.snapshot as { percent?: string } | null)?.percent,
    weightSnapshot: original.find(line => line.feeType === 'SUPPLIER_WEIGHT_FREIGHT')?.snapshot,
  };
}
