import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';

// List metadata only: labels never include file bytes, and no connector/config payloads are loaded.
export const adminLiveOrderSelect = {
  id: true, orderNo: true, clientReference: true, carrierTrackingNumber: true, createdAt: true,
  shipmentStatus: true, feeStatus: true, currency: true, prechargedAmount: true,
  recipientCountryCode: true, estimatedChargeableKg: true,
  reconciliation: { select: { status: true } },
  feeLines: { where: { feeType: { startsWith: 'SURCHARGE_' } }, select: { id: true, feeType: true, snapshot: true } },
  customer: { select: { id: true, customerNo: true, username: true } },
  service: { select: { id: true, code: true, name: true, supplier: { select: { name: true, driverCode: true, environment: true, carrier: { select: { name: true } } } } } },
  labels: { select: { id: true, trackingNumber: true, contentType: true, box: { select: { boxNo: true } }, createdAt: true }, orderBy: { id: 'asc' } },
  dispatchJob: true,
} satisfies Prisma.OrderSelect;

export function orderLiveSnapshot(items: unknown[], previousRevision = '') {
  const revision = createHash('sha256').update(JSON.stringify(items)).digest('hex');
  return revision === previousRevision ? { revision, unchanged: true as const } : { revision, unchanged: false as const, items };
}
