import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Prisma } from '@prisma/client';
import { BillingService } from './billing.service';

test('已取消退款的订单不会再匹配、应用或确认供应商账单', async () => {
  let writes = 0;
  let lineStatus: string | undefined;
  let batchStatus: string | undefined;
  const order = { id: 'order-1', shipmentStatus: 'CANCELLED', feeStatus: 'REFUNDED', prechargedAmount: new Prisma.Decimal('45.24') };
  const batch = { id: 'batch-1', supplierId: 'fedex', currency: 'EUR', status: 'MATCHED', totalRows: 1, lines: [{ id: 'line-1', lineNo: 2, trackingNumber: 'tracking-1', rawData: {}, orderId: order.id, matchStatus: 'MATCHED' }] };
  const tx: any = {
    orderReconciliation: { findUnique: async () => null },
    order: { findUniqueOrThrow: async () => order, update: async () => { writes++; } },
    supplierBillImportBatch: { findUnique: async () => batch, update: async ({ data }: any) => { batchStatus = data.status; } },
    supplierBillImportLine: { update: async ({ data }: any) => { lineStatus = data.matchStatus; } },
  };
  const prisma: any = {
    supplierBillImportBatch: tx.supplierBillImportBatch,
    $transaction: async (action: any) => action(tx),
  };
  const service = new BillingService(prisma, {} as any, {} as any);
  const matched = (service as any).matchRow({ lineNo: 2, trackingNumber: 'tracking-1', rawData: {} }, batch, order, false);
  assert.equal(matched.matchStatus, 'UNMATCHED');
  await service.applyImport('batch-1', 'admin-1');
  assert.equal(lineStatus, 'UNMATCHED');
  assert.equal(batchStatus, 'PARTIALLY_MATCHED');
  assert.equal(writes, 0);

  tx.orderReconciliation.findUnique = async () => ({ id: 'reconciliation-1', status: 'PENDING_FINANCE_CONFIRMATION', order, currency: 'EUR' });
  await assert.rejects(() => service.confirmReconciliation('reconciliation-1', { finalReceivableAmount: '45.24' }, 'admin-1'), /已取消或已退款/);
  assert.equal(writes, 0);
});
