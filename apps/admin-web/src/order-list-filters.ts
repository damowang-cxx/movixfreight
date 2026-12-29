export const orderBillingLabels: Record<string, string> = {
  AWAITING_INVOICE: '待供应商账单', PENDING_FINANCE_CONFIRMATION: '待会计核对', CONFIRMED: '已出账',
};

type Order = { createdAt?: string | Date | null; shipmentStatus?: string; feeStatus?: string; reconciliation?: { status: string } | null;
  orderNo?: string; clientReference?: string | null; carrierTrackingNumber?: string | null; recipientCountryCode?: string;
  customer?: { id?: string; username?: string }; service?: { id?: string; name?: string; supplier?: { name?: string; environment?: string } }; supplierRouteSnapshot?: { supplierName?: string } };
export type OrderListFilters = { keyword?: string; status?: string; serviceId?: string; customerId?: string; environment?: string; billingStatus?: string; startDate?: string; endDate?: string };

const beijingTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
export function orderDateTime(value: string | Date | null | undefined, dateOnly = false) {
  const date = value == null || value === '' ? null : new Date(value);
  if (!date || !Number.isFinite(date.getTime())) return '—';
  const parts = Object.fromEntries(beijingTime.formatToParts(date).map(part => [part.type, part.value]));
  const day = `${parts.year}/${parts.month}/${parts.day}`;
  return dateOnly ? day : `${day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

export function orderBillingStatus(order: Order) {
  if (order.shipmentStatus === 'CANCELLED' || order.feeStatus === 'REFUNDED') return null;
  if (order.reconciliation?.status) return order.reconciliation.status;
  return ({ PRECHARGED: 'AWAITING_INVOICE', FINAL_WEIGHT_PENDING: 'AWAITING_INVOICE', RECONCILIATION_PENDING: 'PENDING_FINANCE_CONFIRMATION', RECONCILED: 'CONFIRMED' } as Record<string, string>)[order.feeStatus ?? ''] ?? null;
}

export function matchesOrderFilters(order: Order, filters: OrderListFilters) {
  const keyword = String(filters.keyword ?? '').trim().toLowerCase();
  if (keyword && ![order.orderNo, order.clientReference, order.carrierTrackingNumber, order.customer?.username, order.supplierRouteSnapshot?.supplierName, order.service?.supplier?.name, order.service?.name, order.recipientCountryCode].some(value => String(value ?? '').toLowerCase().includes(keyword))) return false;
  if (filters.status && order.shipmentStatus !== filters.status || filters.serviceId && order.service?.id !== filters.serviceId || filters.customerId && order.customer?.id !== filters.customerId || filters.environment && order.service?.supplier?.environment !== filters.environment) return false;
  if (filters.billingStatus && orderBillingStatus(order) !== filters.billingStatus) return false;
  if (filters.startDate || filters.endDate) {
    const day = orderDateTime(order.createdAt, true).replaceAll('/', '-');
    if (day === '—' || filters.startDate && day < filters.startDate || filters.endDate && day > filters.endDate) return false;
  }
  return true;
}
