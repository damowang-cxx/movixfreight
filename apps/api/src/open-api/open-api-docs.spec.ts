import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { OpenApiDocsController } from './open-api-docs.controller';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateOpenShipmentDto } from './dto/create-open-shipment.dto';

function document() {
  let html = '';
  new OpenApiDocsController().document({ send: (value: string) => { html = value; } } as any);
  return html;
}

test('public integration page documents only current Open API contracts', () => {
  const html = document();
  for (const item of [
    'Idempotency-Key',
    'shipment.service',
    'id="fields"',
    'declarations[]',
    '/shipments/:shipmentId/label/download',
    '/shipments/:shipmentId/tracking',
    'ORDER_CREATION_FORBIDDEN',
    'LABEL_PROCESSING_FAILED',
  ]) assert.ok(html.includes(item), `missing ${item}`);
  assert.ok(!html.includes('INSUFFICIENT_BALANCE'));
  assert.ok(!html.includes('href="/api/docs"'));
  assert.ok(!html.includes('FEDEX_REGIONAL_ECONOMY'));
  const jsonExamples = [...html.matchAll(/<pre[^>]*>({[\s\S]*?})<\/pre>/g)];
  assert.ok(jsonExamples.length >= 5);
  for (const [, source] of jsonExamples) assert.doesNotThrow(() => JSON.parse(source!));
});

test('customer guide excludes supplier details, operating instructions and development status language', () => {
  const html = document();
  const markdown = readFileSync(resolve(__dirname, '../../../../docs/open-api-v1.md'), 'utf8');
  for (const content of [html, markdown]) {
    for (const internal of ['供应商', '成本', '利润', 'Redis', 'Swagger', 'OAuth', 'GIF', '数据库', 'serviceType', 'driverCode', 'accountFingerprint', 'FEDEX_RELAY', 'UPS_OFFICIAL', 'NEXTSLS_DPD_UK', 'AJWW', 'AJERDPD', 'dfscom.nextsls.com', 'xpresion.in', 'connectors.', 'docker', 'infra/scripts', 'carrier_status_code', 'carrier_description', 'next_sync_at', 'technical_error']) {
      assert.ok(!content.toLowerCase().includes(internal.toLowerCase()), `customer guide contains ${internal}`);
    }
    assert.doesNotMatch(content, /开发中|开发计划|本期|尚未开放|当前未开放|未开发|coming soon|\bTODO\b|\bWIP\b/i);
    assert.ok(content.includes('PAUSED'));
    assert.ok(content.includes('CANCELLED'));
    assert.ok(content.includes('ERP / TMS'));
    assert.ok(content.includes('前导零'));
  }
});

test('all navigation and copy targets exist, and the documented request passes the public DTO', async () => {
  const html = document();
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]));
  for (const [, target] of html.matchAll(/(?:href="#|data-copy=")([^"]+)"/g)) assert.ok(ids.has(target), `missing target ${target}`);
  const request = JSON.parse(html.match(/<pre id="request-code">([\s\S]*?)<\/pre>/)![1]);
  const errors = await validate(plainToInstance(CreateOpenShipmentDto, request), { whitelist: true, forbidNonWhitelisted: true });
  assert.deepEqual(errors, []);
});

test('downloadable text and online JSON examples have the same public contract', () => {
  const html = document();
  const markdown = readFileSync(resolve(__dirname, '../../../../docs/open-api-v1.md'), 'utf8');
  const online = [...html.matchAll(/<pre[^>]*>({[\s\S]*?})<\/pre>/g)].map(([, value]) => JSON.stringify(JSON.parse(value)));
  const text = [...markdown.matchAll(/```json\s*([\s\S]*?)```/g)].map(([, value]) => JSON.stringify(JSON.parse(value)));
  assert.ok(online.length >= 6);
  assert.deepEqual(text, online);
  assert.doesNotMatch(html, /503\s*\/\s*LABEL_PROCESSING_FAILED/);
});
