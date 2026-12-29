import assert from 'node:assert/strict';
import test from 'node:test';
import { stableOrderRows, isPendingOrder } from '../../../packages/order-live/src/index';
import { SerialPoller } from '../../../packages/order-live/src/poller';

test('background updates preserve row membership/order while replacing tracking, labels and statuses together', () => {
  const accepted = ['old-1', 'old-2'];
  const rows = [{ id: 'new-1', labels: [] }, { id: 'old-2', labels: [], carrierTrackingNumber: null }, { id: 'old-1', shipmentStatus: 'GENERATED', carrierTrackingNumber: 'DPD-1', labels: [{ id: 'label1' }] }];
  const result = stableOrderRows(rows, accepted);
  assert.deepEqual(result.rows.map(row => row.id), accepted);
  assert.equal(result.rows[0].carrierTrackingNumber, 'DPD-1');
  assert.equal(result.rows[0].labels[0].id, 'label1');
  assert.equal(result.rows[0].shipmentStatus, 'GENERATED');
  assert.deepEqual(result.pending.map(row => row.id), ['new-1']);
  assert.deepEqual(stableOrderRows(rows, null).rows.map(row => row.id), ['new-1', 'old-2', 'old-1']);
});

test('a large batch does not stop updating after the first 100 orders or shift the current page', () => {
  const ids = Array.from({ length: 250 }, (_, index) => `order-${index}`);
  const fresh = [{ id: 'new-1' }, ...ids.map(id => ({ id, carrierTrackingNumber: `tracking-${id}` }))];
  const result = stableOrderRows(fresh, ids);
  assert.deepEqual(result.rows.slice(30, 60).map(row => row.id), ids.slice(30, 60));
  assert.equal((result.rows[249] as any).carrierTrackingNumber, 'tracking-order-249');
  assert.equal(result.pending.length, 1);
});

test('manual refresh during an active read waits for a fresh second read without overlapping requests', async () => {
  let release!: () => void; let entered!: () => void; let calls = 0; let active = 0; let maxActive = 0;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { entered = resolve; });
  const poller = new SerialPoller(async () => {
    calls++; active++; maxActive = Math.max(maxActive, active);
    if (calls === 1) { entered(); await waiting; }
    active--;
  }, () => 60_000, () => true);
  const first = poller.refresh(); await started;
  const second = poller.refresh(); release();
  await Promise.all([first, second]); poller.stop();
  assert.equal(calls, 2); assert.equal(maxActive, 1);
});

test('closing a detail or switching sessions aborts and discards a late response', async () => {
  let release!: () => void; let signal!: AbortSignal; let writes = 0;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const poller = new SerialPoller(async current => { signal = current; await waiting; if (!current.aborted) writes++; }, () => 60_000, () => true);
  const work = poller.refresh(); poller.stop(); release(); await work;
  assert.equal(signal.aborted, true); assert.equal(writes, 0);
  await poller.refresh(); assert.equal(writes, 0);
});

test('hidden pages do not poll; returning to the page immediately resumes reads', async () => {
  let visible = false; let reads = 0;
  const poller = new SerialPoller(async () => { reads++; }, () => 60_000, () => visible);
  poller.start(); assert.equal(reads, 0);
  visible = true; poller.wake(); await Promise.resolve(); poller.stop();
  assert.equal(reads, 1);
});

test('paused and completed orders stop fast polling, while healthy label waiting continues', () => {
  assert.equal(isPendingOrder({ id: '1', dispatch: { status: 'PAUSED', stage: 'LABEL_WAIT' } }), false);
  assert.equal(isPendingOrder({ id: '1', dispatch: { status: 'READY' } }), false);
  assert.equal(isPendingOrder({ id: '1', dispatch: { status: 'PENDING', stage: 'LABEL_WAIT' } }), true);
});
