import assert from 'node:assert/strict';
import test from 'node:test';
import { unzipSync } from 'fflate';
import { buildLabelArchive } from '../src/customer-order-batch';

test('batch export keeps every box label and reports unavailable files without dropping successful PDFs', async () => {
  const result = await buildLabelArchive([
    { id: 'one', orderNo: 'ORD-1', labels: [{ id: 'a', box: { boxNo: 'BOX-1' } }, { id: 'b', box: { boxNo: 'BOX-2' } }] },
    { id: 'two', orderNo: 'ORD-2', labels: [] },
    { id: 'three', orderNo: 'ORD-3', labels: [{ id: 'c', trackingNumber: 'TRACK-3' }] },
  ], async (_order, label) => {
    if (label.id === 'c') throw new Error('HTTP 404');
    return { bytes: new TextEncoder().encode(`%PDF ${label.id}`), extension: 'pdf' };
  });
  assert.equal(result.exportedCount, 2);
  assert.deepEqual(result.missingOrders, ['ORD-2']);
  assert.deepEqual(result.failures, [{ orderNo: 'ORD-3', labelName: 'TRACK-3', reason: 'HTTP 404' }]);
  assert.ok(result.archive);
  const files = unzipSync(result.archive);
  assert.deepEqual(Object.keys(files).sort(), ['ORD-1/01-BOX-1.pdf', 'ORD-1/02-BOX-2.pdf']);
  assert.equal(new TextDecoder().decode(files['ORD-1/01-BOX-1.pdf']), '%PDF a');
});

test('batch export does not create an empty ZIP', async () => {
  const result = await buildLabelArchive([{ id: 'one', orderNo: 'ORD-1', labels: [] }], async () => { throw new Error('unexpected download'); });
  assert.equal(result.archive, null);
  assert.deepEqual(result.missingOrders, ['ORD-1']);
});
