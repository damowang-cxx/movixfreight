// Run after tsc, also inside the Linux image. No supplier or database calls.
require('reflect-metadata');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { NextslsDpdLabelService } = require('../dist/orders/nextsls-dpd-label.service');
const { NextslsDpdShipmentService } = require('../dist/orders/nextsls-dpd-shipment.service');

(async () => {
  const python = process.env.NEXTSLS_DPD_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');
  const fixture = path.join(__dirname, 'test_nextsls_dpd_label.py');
  const source = execFileSync(python, [fixture, '--fixture']);
  const service = new NextslsDpdLabelService();
  const result = await service.sanitize(source);
  const text = execFileSync(python, [fixture, '--text'], { input: result, encoding: 'utf8' });
  assert.match(text, /Phone:/);
  assert.doesNotMatch(text, /02073790344/);
  assert.match(text, /Account:115851/);
  assert.match(text, /TRACK-123456789/);
  assert.deepEqual(await service.sanitize(result), result);
  await assert.rejects(() => service.sanitize(Buffer.from('%PDF-invalid')), error => error.phase === 'LOCAL' && /原件未发布/.test(error.message));
  const dependencies = Reflect.getMetadata('design:paramtypes', NextslsDpdShipmentService);
  assert.equal(dependencies[4], NextslsDpdLabelService);
  console.log('PASS: compiled Nextsls DPD PDF processor, text removal, idempotence, fail-closed behavior and DI; no network/database');
})().catch(error => { console.error(error); process.exitCode = 1; });
