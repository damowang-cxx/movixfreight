import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { matchesOrderFilters, orderBillingLabels, orderBillingStatus, orderDateTime } from '../src/order-list-filters';

test('下单日期及完整时间固定北京时间，范围含首尾日且不受浏览器时区影响', () => {
  assert.equal(orderDateTime('2026-12-25T09:29:29Z'), '2026/12/25 17:29:29');
  assert.equal(orderDateTime('2026-12-25T09:29:29Z', true), '2026/12/25');
  assert.equal(orderDateTime('2026-12-31T16:00:00Z'), '2027/01/01 00:00:00');
  const filters = { startDate: '2026-12-25', endDate: '2026-12-25' };
  for (const createdAt of ['2026-12-24T16:00:00Z', '2026-12-25T15:59:59.999Z']) assert.equal(matchesOrderFilters({ createdAt }, filters), true);
  for (const createdAt of ['2026-12-24T15:59:59.999Z', '2026-12-25T16:00:00Z', 'invalid', null]) assert.equal(matchesOrderFilters({ createdAt }, filters), false);
  assert.equal(orderDateTime(null), '—');
  assert.equal(matchesOrderFilters({ createdAt: '2026-12-26T01:00:00Z' }, { startDate: '2026-12-25' }), true);
});

test('三类对账状态覆盖原状态和打回重审，取消退款不误归入待账单，已确认显示已出账', () => {
  const order = { shipmentStatus: 'GENERATED', feeStatus: 'PRECHARGED', reconciliation: null as { status: string } | null };
  assert.equal(orderBillingStatus(order), 'AWAITING_INVOICE');
  order.feeStatus = 'RECONCILIATION_PENDING'; order.reconciliation = { status: 'PENDING_FINANCE_CONFIRMATION' };
  assert.equal(orderBillingStatus(order), 'PENDING_FINANCE_CONFIRMATION');
  order.feeStatus = 'RECONCILED'; order.reconciliation.status = 'CONFIRMED';
  assert.equal(orderBillingLabels[orderBillingStatus(order)!], '已出账');
  order.feeStatus = 'RECONCILIATION_PENDING'; order.reconciliation.status = 'PENDING_FINANCE_CONFIRMATION';
  assert.equal(matchesOrderFilters(order, { billingStatus: 'CONFIRMED' }), false);
  assert.equal(matchesOrderFilters(order, { billingStatus: 'PENDING_FINANCE_CONFIRMATION' }), true);
  assert.equal(orderBillingStatus({ ...order, shipmentStatus: 'CANCELLED' }), null);
  assert.equal(orderBillingStatus({ ...order, feeStatus: 'REFUNDED' }), null);
});

test('日期及对账状态与原有搜索、客户、服务、环境、订单状态组合筛选', () => {
  const order = { createdAt: '2026-12-24T16:00:00Z', feeStatus: 'PRECHARGED', shipmentStatus: 'GENERATED', clientReference: 'ERP-001', customer: { id: 'c', username: '甲' }, service: { id: 's', name: 'FedEx', supplier: { environment: 'PRODUCTION' } } };
  const filters = { startDate: '2026-12-25', endDate: '2026-12-25', billingStatus: 'AWAITING_INVOICE', keyword: 'erp-001', customerId: 'c', serviceId: 's', environment: 'PRODUCTION', status: 'GENERATED' };
  assert.equal(matchesOrderFilters(order, filters), true);
  for (const change of [{ keyword: 'no-match' }, { customerId: 'other' }, { serviceId: 'other' }, { environment: 'SANDBOX' }, { status: 'CANCELLED' }, { billingStatus: 'CONFIRMED' }, { startDate: '2026-12-26' }]) assert.equal(matchesOrderFilters(order, { ...filters, ...change }), false);
  assert.equal(matchesOrderFilters(order, {}), true);
});
