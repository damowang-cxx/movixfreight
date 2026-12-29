import assert from 'node:assert/strict';
import test from 'node:test';
import { ConnectorAuditService, connectorAuditValue, connectorLogCutoff } from './connector-audit.service';

test('请求响应日志保留业务内容，移除凭据与面单二进制', () => {
  const result: any = connectorAuditValue({ token: 'secret', Authorization: 'Bearer secret', body: { reference: 'ORD-SHORT', name: 'Recipient' }, info: 'supplier echoed secret', encodedLabel: 'pdf', relabel: 0 }, ['secret']);
  assert.equal(result.body.reference, 'ORD-SHORT');
  assert.equal(result.body.name, 'Recipient');
  assert.equal(result.info, 'supplier echoed [REDACTED]');
  assert.equal(result.encodedLabel, '[BINARY OMITTED]');
  assert.equal(result.relabel, 0);
  assert.equal(JSON.stringify(result).includes('secret'), false);
});

test('清理只删除早于 30 天的接口日志，边界当天及新日志保留', async () => {
  const now = new Date('2027-01-31T00:00:00Z');
  assert.equal(connectorLogCutoff(now).toISOString(), '2027-01-01T00:00:00.000Z');
  let rows = [{ id: 'expired', createdAt: new Date('2026-12-31T23:59:59Z') }, { id: 'boundary', createdAt: new Date('2027-01-01T00:00:00Z') }, { id: 'new', createdAt: now }];
  const service = new ConnectorAuditService({ connectorCallLog: {
    findMany: async ({ where, take }: any) => rows.filter(row => row.createdAt < where.createdAt.lt).slice(0, take),
    deleteMany: async ({ where }: any) => { const before = rows.length; rows = rows.filter(row => !(where.id.in.includes(row.id) && row.createdAt < where.createdAt.lt)); return { count: before - rows.length }; },
  } } as any, {} as any);
  await service.cleanup(now);
  assert.deepEqual(rows.map(row => row.id), ['boundary', 'new']);
});
