import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Prisma } from '@prisma/client';
import { BillingService } from './billing.service';

const d = (v: string) => new Prisma.Decimal(v);
const confirmedAt = new Date('2026-12-01T10:00:00Z');
const input = { reason: '核实收费重后重新计费', expectedConfirmedAt: confirmedAt.toISOString() };
function fixture(difference = '5.40') {
  const adjustment = d(difference);
  const wallet: any = { id: 'wallet', balance: d('100'), currency: 'EUR' };
  const final = d('20').plus(adjustment);
  const finalLine: any = { id: 'final', amount: final, currency: 'EUR', isFinal: true, snapshot: { settlementLedgerId: adjustment.isZero() ? null : 'original' } };
  const order: any = { id: 'order', orderNo: 'ORD', currency: 'EUR', customerId: 'customer', shipmentStatus: 'GENERATED', feeStatus: 'RECONCILED', finalReceivableAmount: final,
    customer: { customerNo: 'CUS', username: 'C', status: 'NORMAL', wallets: [wallet] }, feeLines: [finalLine] };
  const record: any = { id: 'r', status: 'CONFIRMED', order, currency: 'EUR', prechargedAmount: d('20'), finalAmount: final, differenceAmount: adjustment,
    confirmedAt, confirmedById: 'finance', confirmationNote: '已核实' };
  const ledgers: any[] = adjustment.isZero() ? [] : [{ id: 'original', type: adjustment.gt(0) ? 'RECONCILIATION_DEBIT' : 'RECONCILIATION_REFUND', amount: adjustment.negated() }];
  const events: any[] = [];
  let writes = 0;
  const tx: any = {
    orderReconciliation: { findUnique: async () => record, update: async ({ data }: any) => { writes++; return Object.assign(record, data); } },
    walletLedger: { findMany: async () => ledgers, create: async ({ data }: any) => { writes++; const line = { id: 'reverse', ...data }; ledgers.push(line); return line; } },
    customerWallet: { update: async ({ data }: any) => { writes++; Object.assign(wallet, data); } },
    customer: { update: async ({ data }: any) => { writes++; Object.assign(order.customer, data); } },
    orderFeeLine: { update: async ({ data }: any) => { writes++; Object.assign(finalLine, data); } },
    order: { update: async ({ data }: any) => { writes++; events.push(data.feeLines.create); order.feeStatus = data.feeStatus; order.finalReceivableAmount = data.finalReceivableAmount; } },
  };
  const service = new BillingService({ $transaction: async (run: any, options: any) => { assert.equal(options.isolationLevel, 'Serializable'); return run(tx); } } as any, { evaluateInTransaction: async () => {} } as any, {} as any);
  return { service, record, order, finalLine, wallet, ledgers, events, writes: () => writes };
}

test('打回撤销上次补扣或退款，零差额无流水，保留原快照和确认历史且不能重复执行', async () => {
  for (const difference of ['5.40', '-3.00', '0']) {
    const f = fixture(difference);
    const result = await f.service.reopenReconciliation('r', input, 'finance-2');
    assert.equal(result.walletBalance.toFixed(2), d('100').plus(difference).toFixed(2));
    assert.equal(f.record.status, 'PENDING_FINANCE_CONFIRMATION'); assert.equal(f.record.confirmedAt, null); assert.equal(f.record.finalAmount, null);
    assert.equal(f.order.feeStatus, 'RECONCILIATION_PENDING'); assert.equal(f.order.finalReceivableAmount, null); assert.equal(f.finalLine.isFinal, false);
    assert.equal(f.events[0].snapshot.previousConfirmedAt, input.expectedConfirmedAt);
    assert.equal(f.events[0].snapshot.previousConfirmationNote, '已核实'); assert.equal(f.events[0].snapshot.reopenedById, 'finance-2');
    assert.equal(f.events[0].snapshot.reason, input.reason);
    if (difference === '0') assert.equal(f.ledgers.length, 0);
    else { assert.equal(f.ledgers.length, 2); assert.equal(f.ledgers[1].type, 'REVERSAL'); assert.equal(f.ledgers[1].reversalOfId, 'original'); assert.equal(f.ledgers[1].amount.toString(), d(difference).toString()); }
    const writes = f.writes();
    await assert.rejects(f.service.reopenReconciliation('r', input, 'finance-2'), /只有已出账/);
    assert.equal(f.writes(), writes);
  }
});

test('取消退款、旧确认版本、非确认状态及不一致流水均拒绝且不改余额', async () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { f.record.status = 'PENDING_FINANCE_CONFIRMATION'; },
    (f: ReturnType<typeof fixture>) => { f.record.confirmedAt = new Date('2026-12-02'); },
    (f: ReturnType<typeof fixture>) => { f.order.shipmentStatus = 'CANCELLED'; },
    (f: ReturnType<typeof fixture>) => { f.order.feeStatus = 'REFUNDED'; },
    (f: ReturnType<typeof fixture>) => { f.order.currency = 'GBP'; },
    (f: ReturnType<typeof fixture>) => { f.record.differenceAmount = d('99'); },
    (f: ReturnType<typeof fixture>) => { f.ledgers[0].amount = d('-99'); },
    (f: ReturnType<typeof fixture>) => { f.ledgers.length = 0; },
    (f: ReturnType<typeof fixture>) => { f.ledgers.push({ ...f.ledgers[0], id: 'duplicate' }); },
    (f: ReturnType<typeof fixture>) => { f.finalLine.snapshot.settlementLedgerId = 'another-confirmation'; },
  ]) {
    const f = fixture(); mutate(f);
    await assert.rejects(f.service.reopenReconciliation('r', input, 'finance-2'));
    assert.equal(f.wallet.balance.toFixed(2), '100.00'); assert.equal(f.writes(), 0);
  }
  const f = fixture();
  await assert.rejects(f.service.reopenReconciliation('r', { ...input, reason: '  ' }, 'finance-2'), /打回原因/);
  assert.equal(f.writes(), 0);
});

test('历史确认无流水关联字段可核对实际流水，已撤销的历史结算不再次撤销，冻结状态保持', async () => {
  const f = fixture(); f.finalLine.snapshot = {}; f.order.customer.status = 'FROZEN';
  f.ledgers.push({ id: 'old', type: 'RECONCILIATION_DEBIT', amount: d('-50') }, { id: 'old-reversal', type: 'REVERSAL', reversalOfId: 'old', amount: d('50') });
  await f.service.reopenReconciliation('r', input, 'finance-2');
  assert.equal(f.ledgers.at(-1).reversalOfId, 'original'); assert.equal(f.order.customer.status, 'FROZEN');
  const debit = fixture('-3'); debit.wallet.balance = d('1');
  await debit.service.reopenReconciliation('r', input, 'finance-2');
  assert.equal(debit.wallet.balance.toFixed(2), '-2.00'); assert.equal(debit.order.customer.status, 'ARREARS');
});
