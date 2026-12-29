import assert from 'node:assert/strict';
import test from 'node:test';
import { ShipmentDispatchJobStatus, ShipmentStatus } from '@prisma/client';
import { OrdersService } from './orders.service';

function service() {
  return new OrdersService({} as any, {} as any, {} as any, {} as any);
}

test('新系统订单号保留 ORD 前缀并缩短为 16 字符，账务流水编号格式独立', () => {
  const orderNo = (service() as any).number('ORD');
  assert.match(orderNo, /^ORD-[A-F0-9]{12}$/);
  assert.equal(orderNo.length, 16);
  assert.match((service() as any).number('LED'), /^LED-\d{8}-[A-F0-9]{8}$/);
});

test('保留客户箱号，并为缺失箱号生成订单号前缀且避免冲突', () => {
  const normalized = (service() as any).normalizeBoxNumbers([
    { boxNo: 'CUSTOM-01', weightKg: '1', lengthCm: '1', widthCm: '1', heightCm: '1', items: [] },
    { boxNo: 'ORD-TEST-001', weightKg: '1', lengthCm: '1', widthCm: '1', heightCm: '1', items: [] },
    { boxNo: '', weightKg: '1', lengthCm: '1', widthCm: '1', heightCm: '1', items: [] },
    { weightKg: '1', lengthCm: '1', widthCm: '1', heightCm: '1', items: [] },
  ], 'ORD-TEST');

  assert.deepEqual(normalized.map((box: { boxNo: string }) => box.boxNo), ['CUSTOM-01', 'ORD-TEST-001', 'ORD-TEST-002', 'ORD-TEST-003']);
});

test('超过十分钟未领取的面单任务显示为待核查，并仅向管理员暴露技术信息', () => {
  const order = { shipmentStatus: ShipmentStatus.SUBMITTED, labels: [], dispatchJob: { status: ShipmentDispatchJobStatus.PENDING, stage: 'QUEUED', queuedAt: new Date(Date.now() - 11 * 60_000), updatedAt: new Date(), errorMessage: 'Redis connection refused' } };
  const admin = service().dispatchSummary(order, true);
  const customer = service().dispatchSummary(order, false);
  assert.equal(admin.status, 'STALLED');
  assert.equal(admin.reasonCode, 'WORKER_NOT_CLAIMED');
  assert.equal(admin.technicalDetail, 'Redis connection refused');
  assert.equal(customer.status, 'STALLED');
  assert.equal('technicalDetail' in customer, false);
});

test('供应商未接入自动打单时显示已阻止而非伪造面单状态', () => {
  const summary = service().dispatchSummary({ shipmentStatus: ShipmentStatus.SUBMITTED, labels: [], dispatchJob: { status: ShipmentDispatchJobStatus.BLOCKED, stage: 'UNSUPPORTED', reasonCode: 'DRIVER_NOT_SUPPORTED', publicMessage: '当前供应商连接暂不支持自动生成面单', updatedAt: new Date() } }, false);
  assert.equal(summary.status, 'BLOCKED');
  assert.equal(summary.message, '当前服务暂不支持自动生成面单');
  assert.equal(summary.retryAllowed, false);
});

test('取消结果未知优先于旧的已完成面单任务，不能错误显示已生成', () => {
  const result = service().dispatchSummary({ shipmentStatus: ShipmentStatus.UNKNOWN, labels: [{ id: 'label1' }], dispatchJob: { status: ShipmentDispatchJobStatus.COMPLETED, stage: 'READY', reasonCode: 'LABEL_READY', publicMessage: '面单已生成' } }, false);
  assert.equal(result.status, 'UNKNOWN');
  assert.equal(result.retryAllowed, false);
});

test('建单结果未知时显示人工核查说明且禁止重试', () => {
  const result = service().dispatchSummary({ shipmentStatus: ShipmentStatus.UNKNOWN, labels: [], dispatchJob: { status: ShipmentDispatchJobStatus.UNKNOWN, publicMessage: '请按系统订单号向渠道商核查，勿重复提交。' } }, false);
  assert.equal(result.message, '订单处理结果待确认，请勿重复下单并联系管理员核查');
  assert.equal(result.retryAllowed, false);
});

test('供应商明确拒绝时，失败订单展示原始业务原因', () => {
  const order: any = { shipmentStatus: 'FAILED', labels: [], dispatchJob: { status: 'FAILED', reasonCode: 'SUPPLIER_REJECTED', publicMessage: '供应商报错：Maximum length exceeded shippingRef2', errorMessage: 'technical detail', updatedAt: new Date() } };
  for (const admin of [true, false]) {
    const result = service().dispatchSummary(order, admin);
    assert.equal(result.status, 'FAILED');
    assert.match(result.message, /shippingRef2/);
  }
});

test('管理员接口日志分页固定当前订单，并只查询近 30 天', async () => {
  const queries: any[] = [];
  const db: any = { order: { findUnique: async () => ({ id: 'order1' }) }, connectorCallLog: { findMany: async (query: any) => { queries.push(query); return [{ id: 'log1' }]; }, count: async (query: any) => { queries.push(query); return 21; } } };
  const orders = new OrdersService(db, {} as any, {} as any, {} as any);
  const result = await orders.connectorLogsForAdmin('order1', 2, 20);
  assert.equal(result.total, 21);
  assert.equal(result.retentionDays, 30);
  assert.equal(queries[0].skip, 20);
  assert.ok(queries.every(query => query.where.orderId === 'order1'));
  assert.ok(queries[0].where.createdAt.gte instanceof Date);
  await assert.rejects(() => orders.connectorLogsForAdmin('order1', 1, 1000), /分页参数无效/);
});
