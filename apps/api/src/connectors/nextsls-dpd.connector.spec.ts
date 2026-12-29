import assert from 'node:assert/strict';
import test from 'node:test';
import { NextslsDpdConnector, NextslsRequestError } from './nextsls-dpd.connector';
import { ConnectorAuditService } from './connector-audit.service';

const profile: any = { baseUrl: 'https://dfscom.nextsls.com', token: 'private-token' };
test('HTTP 200 的业务拒绝保留完整请求和供应商原因，并先保存请求再调用网络', async t => {
  const logs: any[] = [];
  const audit = new ConnectorAuditService({ connectorCallLog: { create: async ({ data }: any) => { const row = { id: 'log1', ...data }; logs.push(row); return row; }, update: async ({ data }: any) => Object.assign(logs[0], data) } } as any, {} as any);
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async () => {
    assert.equal(logs.length, 1);
    return new Response(JSON.stringify({ status: 0, info: '1001 Maximum length exceeded shippingRef2 private-token' }), { status: 200 });
  };
  const connector = new NextslsDpdConnector(audit);
  await assert.rejects(() => connector.post(profile, 'create', { shipment: { client_reference: 'ORD-123456789ABC', parcels: [{ number: 'P0001' }] } }, { orderId: 'order1' }), (error: any) => error instanceof NextslsRequestError && error.businessRejected && !error.supplierReason!.includes('private-token'));
  assert.equal(logs[0].status, 'FAILED');
  assert.equal(logs[0].httpStatus, 200);
  assert.equal(logs[0].requestPayload.payload.shipment.parcels[0].number, 'P0001');
  assert.match(logs[0].responsePayload.info, /Maximum length exceeded/);
  assert.equal(JSON.stringify(logs).includes('private-token'), false);
});

test('未知结构和断连不伪装成供应商明确拒绝', async t => {
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  const connector = new NextslsDpdConnector();
  globalThis.fetch = async () => new Response('<html>upstream unavailable</html>', { status: 502 });
  await assert.rejects(() => connector.post(profile, 'create', {}), (error: any) => error instanceof NextslsRequestError && !error.businessRejected && error.body.rawText.includes('upstream unavailable'));
  globalThis.fetch = async () => new Response(JSON.stringify({ status: null, info: 'gateway error' }));
  await assert.rejects(() => connector.post(profile, 'create', {}), (error: any) => error instanceof NextslsRequestError && !error.businessRejected);
  globalThis.fetch = async () => { throw new TypeError('socket disconnected'); };
  await assert.rejects(() => connector.post(profile, 'create', {}), (error: any) => error instanceof NextslsRequestError && !error.businessRejected && error.status === null);
});

test('实测 HTTP 面单地址升级为 HTTPS，且不向面单域名转发 API token', async t => {
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; });
  let requested = false;
  globalThis.fetch = async (url, options) => {
    requested = true;
    assert.equal(String(url), 'https://mw.nextsls.com/fs/label?mwid=sample');
    assert.equal((options?.headers as any)?.Authorization, undefined);
    return new Response(Buffer.from('%PDF-test'), { headers: { 'Content-Type': 'application/pdf' } });
  };
  const pdf = await new NextslsDpdConnector().label(profile, 'http://mw.nextsls.com/fs/label?mwid=sample');
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.equal(requested, true);
});
