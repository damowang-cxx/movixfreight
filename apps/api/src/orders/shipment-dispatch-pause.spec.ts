import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { OrdersService } from './orders.service';
import { ShipmentDispatchQueueService } from '../open-api/shipment-dispatch-queue.service';
import { DISPATCH_PAUSE_REASON } from './shipment-dispatch-pause';
import { NextslsRequestError } from '../connectors/nextsls-dpd.connector';
import { OrdersAdminController } from './orders-admin.controller';
import { ADMIN_ROLES_KEY } from '../auth/decorators';

function harness() {
  const job: any = { orderId: 'order1', status: 'PENDING', stage: 'LABEL_WAIT', reasonCode: 'LABEL_QUERY_FAILED', errorMessage: 'Create Label Login Fail.', claimedAt: new Date(0), startedAt: new Date(), updatedAt: new Date() };
  const order: any = { id: 'order1', orderNo: 'ORD-TEST', shipmentStatus: 'GENERATING', feeStatus: 'PRECHARGED', prechargedAmount: '10', labels: [], dispatchJob: job };
  const scheduled: any[] = [];
  let writes = 0;
  const matchesStatus = (actual: string, expected: any) => !expected || (typeof expected === 'string' ? actual === expected : expected.in.includes(actual));
  const db: any = {
    order: { findUnique: async () => structuredClone(order), updateMany: async ({ where, data }: any) => {
      if (!matchesStatus(order.shipmentStatus, where.shipmentStatus) || where.labels && order.labels.length || where.dispatchJob && !matchesStatus(job.status, where.dispatchJob.is.status)) return { count: 0 };
      Object.assign(order, data); writes++; return { count: 1 };
    } },
    shipmentDispatchJob: {
      findUnique: async () => structuredClone(job),
      findMany: async () => job.status === 'PENDING' ? [{ orderId: order.id }] : [],
      updateMany: async ({ where, data }: any) => {
        if (!matchesStatus(job.status, where.status) || where.order && !matchesStatus(order.shipmentStatus, where.order.shipmentStatus)) return { count: 0 };
        Object.assign(job, data, { updatedAt: new Date() }); writes++; return { count: 1 };
      },
    },
    $transaction: async (fn: any, options: any) => { assert.equal(options.isolationLevel, 'Serializable'); return fn(db); },
  };
  const orders = new OrdersService(db, {} as any, {} as any, {} as any);
  const queue = (operations: any) => {
    const service = new ShipmentDispatchQueueService({ get: () => undefined } as any, db, operations);
    (service as any).queue = { add: async (...args: any[]) => { scheduled.push(args); } };
    return service as any;
  };
  return { job, order, db, orders, queue, scheduled, writes: () => writes };
}

test('暂停旧的面单轮询任务解除部署拦截，保留错误与预扣款，并记录操作人', async () => {
  const h = harness();
  assert.equal(h.orders.dispatchSummary(h.order, true).pauseAllowed, true);
  assert.equal((await h.orders.pauseDispatchForAdmin('order1', 'admin1')).paused, true);
  assert.equal(h.order.shipmentStatus, 'UNKNOWN');
  assert.equal(h.job.status, 'UNKNOWN');
  assert.equal(h.job.stage, 'PAUSED');
  assert.equal(h.job.claimedAt, null);
  assert.match(h.job.errorMessage, /Create Label Login Fail/);
  assert.match(h.job.errorMessage, /操作人=admin1/);
  assert.equal(h.order.feeStatus, 'PRECHARGED');
  assert.equal(h.order.prechargedAmount, '10');
  const blockers = Number(h.order.shipmentStatus === 'GENERATING') + Number(h.job.status === 'PROCESSING');
  assert.equal(blockers, 0);
  const admin = h.orders.dispatchSummary(h.order, true);
  const customer = h.orders.dispatchSummary(h.order, false);
  assert.equal(admin.status, 'PAUSED');
  assert.equal(admin.pauseAllowed, false);
  assert.equal(customer.status, 'PAUSED');
  assert.equal('technicalDetail' in customer, false);
  assert.equal('pauseAllowed' in customer, false);
  assert.equal(customer.retryAllowed, false);
  const writes = h.writes();
  assert.equal((await h.orders.pauseDispatchForAdmin('order1', 'admin2')).alreadyPaused, true);
  assert.equal(h.writes(), writes);
});

test('暂停后，Redis 的旧任务重投及 Worker 扫描不会再次提单或查询面单', async () => {
  const h = harness(); let calls = 0;
  await h.orders.pauseDispatchForAdmin('order1', 'admin1');
  const queue = h.queue({ create: async () => { calls++; }, pollLabels: async () => { calls++; } });
  await Promise.all([queue.process('order1'), queue.process('order1')]);
  await queue.enqueuePending();
  assert.equal(calls, 0);
  assert.equal(h.scheduled.length, 0);
});

for (const outcome of ['pending', 'ready', 'rejected']) test(`处理中暂停后，迟到的 ${outcome} 响应不会覆盖暂停状态或重新排队`, async () => {
  const h = harness();
  let release!: () => void; let started!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const entered = new Promise<void>(resolve => { started = resolve; });
  const queue = h.queue({ pollLabels: async () => {
    started(); await waiting;
    if (outcome === 'rejected') throw new NextslsRequestError('supplier rejection', 200, { status: 0, info: 'supplier rejection' });
    return { orderId: 'order1', labelCount: outcome === 'ready' ? 1 : 0, pendingLabels: outcome === 'pending' };
  } });
  const processing = queue.process('order1'); await entered;
  await h.orders.pauseDispatchForAdmin('order1', 'admin1');
  release(); await processing;
  assert.equal(h.order.shipmentStatus, 'UNKNOWN');
  assert.equal(h.job.status, 'UNKNOWN');
  assert.equal(h.job.reasonCode, DISPATCH_PAUSE_REASON);
  assert.match(h.job.errorMessage, /操作人=admin1/);
  assert.equal(h.scheduled.length, 0);
});

test('创建前暂停会中止阶段回调，不再向供应商发送创建请求', async () => {
  const h = harness(); h.order.shipmentStatus = 'SUBMITTED'; h.job.stage = 'QUEUED';
  let sent = 0;
  const queue = h.queue({ create: async (_id: string, onStage: any) => {
    await h.orders.pauseDispatchForAdmin('order1', 'admin1');
    await onStage('CREATING');
    sent++;
  } });
  await queue.process('order1');
  assert.equal(sent, 0);
  assert.equal(h.job.stage, 'PAUSED');
  assert.equal(h.order.shipmentStatus, 'UNKNOWN');
});

test('已有面单、已取消或没有自动任务的订单不能暂停', async () => {
  for (const status of ['GENERATED', 'CANCELLED', 'RECEIVED', 'FAILED']) {
    const h = harness(); h.order.shipmentStatus = status;
    await assert.rejects(() => h.orders.pauseDispatchForAdmin('order1', 'admin1'), /仅可暂停/);
    assert.equal(h.writes(), 0);
  }
  const h = harness(); h.order.labels = [{ id: 'label1' }];
  await assert.rejects(() => h.orders.pauseDispatchForAdmin('order1', 'admin1'), /仅可暂停/);
  h.order.labels = []; h.order.dispatchJob = null;
  await assert.rejects(() => h.orders.pauseDispatchForAdmin('order1', 'admin1'), /仅可暂停/);
  assert.equal(h.writes(), 0);
  const cancelling = harness(); cancelling.job.stage = 'QUEUED';
  await assert.rejects(() => cancelling.orders.pauseDispatchForAdmin('order1', 'admin1'), /仅可暂停/);
  assert.equal(cancelling.writes(), 0);
});

test('并发生成已经赢得状态更新时，暂停不能覆盖已生成面单', async () => {
  const h = harness();
  h.db.order.updateMany = async () => {
    h.order.shipmentStatus = 'GENERATED'; h.order.labels = [{ id: 'label1' }];
    return { count: 0 };
  };
  await assert.rejects(() => h.orders.pauseDispatchForAdmin('order1', 'admin1'), /订单状态已改变/);
  assert.equal(h.order.shipmentStatus, 'GENERATED');
  assert.equal(h.order.labels.length, 1);
  assert.equal(h.job.reasonCode, 'LABEL_QUERY_FAILED');
});

test('暂停接口沿用管理员运营权限，并从登录身份传递操作人', async () => {
  assert.deepEqual(Reflect.getMetadata(ADMIN_ROLES_KEY, OrdersAdminController), ['SUPER_ADMIN', 'OPERATIONS']);
  let args: any[] = [];
  const controller = new OrdersAdminController({} as any, { pauseDispatchForAdmin: async (...input: any[]) => { args = input; return { paused: true }; } } as any, {} as any, {} as any, {} as any, {} as any);
  await controller.pauseDispatch('order1', { sub: 'admin1' } as any);
  assert.deepEqual(args, ['order1', 'admin1']);
});
