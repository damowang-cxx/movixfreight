import { useCallback, useEffect, useRef, useState } from 'react';
import { SerialPoller } from './poller';

export type OrderRow = { id: string; orderNo?: string; dispatch?: { status?: string; stage?: string; message?: string }; [key: string]: any };
export type OrderRequest = (path: string, options?: RequestInit) => Promise<Response>;
export function isPendingOrder(order: OrderRow) {
  if (['PAUSED', 'READY', 'FAILED', 'UNKNOWN', 'BLOCKED', 'CANCELLED'].includes(order.dispatch?.status ?? '')) return false;
  return ['LABEL_WAIT', 'LABEL_POLL'].includes(order.dispatch?.stage ?? '') || !['STALLED'].includes(order.dispatch?.status ?? '');
}
const failureStates = ['FAILED', 'UNKNOWN', 'STALLED', 'BLOCKED'];
const reason = (error: unknown) => error instanceof Error ? error.message : '订单同步暂时中断';
function listen(poller: SerialPoller) {
  const wake = () => poller.wake();
  document.addEventListener('visibilitychange', wake); window.addEventListener('online', wake); window.addEventListener('focus', wake);
  poller.start();
  return () => { poller.stop(); document.removeEventListener('visibilitychange', wake); window.removeEventListener('online', wake); window.removeEventListener('focus', wake); };
}

export function useLiveOrders(request: OrderRequest, basePath: string, enabled: boolean, onFailures?: (orders: OrderRow[]) => void) {
  const [rows, setRows] = useState<OrderRow[]>([]);
  const [state, setState] = useState({ loaded: false, busy: false, error: '', syncedAt: null as Date | null });
  const poller = useRef<SerialPoller | null>(null);
  const notify = useRef(onFailures); notify.current = onFailures;
  useEffect(() => {
    setRows([]); setState({ loaded: false, busy: false, error: '', syncedAt: null });
    if (!enabled) return;
    let current: OrderRow[] = []; let revision = ''; let failures = 0;
    const alerted = new Set<string>();
    const worker = new SerialPoller(async signal => {
      setState(previous => ({ ...previous, busy: true }));
      try {
        const response = await request(`${basePath}/live?revision=${encodeURIComponent(revision)}`, { signal, cache: 'no-store' });
        const data = await response.json();
        if (signal.aborted) return;
        if (typeof data.revision !== 'string' || (!data.unchanged && !Array.isArray(data.items))) throw new Error('订单同步响应不完整，正在等待重试');
        if (!data.unchanged) {
          const previous = new Map(current.map(order => [order.id, order]));
          const changed = data.items.filter((order: OrderRow) => previous.has(order.id) && isPendingOrder(previous.get(order.id)!) && failureStates.includes(order.dispatch?.status ?? '') && !alerted.has(order.id));
          changed.forEach((order: OrderRow) => alerted.add(order.id));
          current = data.items; setRows(current);
          if (changed.length) notify.current?.(changed);
        }
        revision = data.revision; failures = 0;
        setState({ loaded: true, busy: false, error: '', syncedAt: new Date() });
      } catch (error) {
        if (!signal.aborted) { failures++; setState(previous => ({ ...previous, busy: false, error: reason(error) })); }
      }
    }, () => failures ? Math.min(60_000, 5_000 * 2 ** Math.min(failures, 4)) : current.some(isPendingOrder) ? 5_000 : 10_000);
    poller.current = worker;
    const stop = listen(worker);
    return () => { stop(); if (poller.current === worker) poller.current = null; };
  }, [request, basePath, enabled]);
  const refresh = useCallback(() => poller.current?.refresh() ?? Promise.resolve(), []);
  return { rows, ...state, refresh };
}
export type LiveOrders = ReturnType<typeof useLiveOrders>;

/** Keep membership/order stable while paging or selecting; still replace every existing row's data. */
export function stableOrderRows<T extends { id: string }>(rows: T[], acceptedIds: string[] | null) {
  if (acceptedIds === null) return { rows, pending: [] as T[] };
  const byId = new Map(rows.map(row => [row.id, row]));
  const accepted = new Set(acceptedIds);
  return { rows: acceptedIds.flatMap(id => byId.has(id) ? [byId.get(id)!] : []), pending: rows.filter(row => !accepted.has(row.id)) };
}
export function useStableOrders(rows: OrderRow[], allowNew: boolean) {
  const [accepted, setAccepted] = useState<string[] | null>(null);
  useEffect(() => { if (allowNew || accepted === null && rows.length) setAccepted(rows.map(row => row.id)); }, [rows, allowNew, accepted === null]);
  const result = stableOrderRows(rows, allowNew ? null : accepted);
  return { ...result, admitNew: () => setAccepted(rows.map(row => row.id)) };
}

export function useLiveOrderDetail(request: OrderRequest, basePath: string) {
  const [id, setId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [error, setError] = useState('');
  const poller = useRef<SerialPoller | null>(null);
  const currentId = useRef(id);
  useEffect(() => {
    setDetail(null); setError('');
    if (!id || currentId.current !== id) return;
    let current: OrderRow | null = null;
    const worker = new SerialPoller(async signal => {
      try {
        const data = await (await request(`${basePath}/${encodeURIComponent(id)}`, { signal, cache: 'no-store' })).json();
        if (signal.aborted || currentId.current !== id) return;
        if (data.id !== id) throw new Error('订单详情响应不匹配，请重试');
        current = data; setDetail(data); setError('');
      } catch (failure) { if (!signal.aborted && currentId.current === id) setError(reason(failure)); }
    }, () => current && !isPendingOrder(current) ? 10_000 : 5_000);
    poller.current = worker; const stop = listen(worker);
    return () => { stop(); if (poller.current === worker) poller.current = null; };
  }, [id, request, basePath]);
  const close = useCallback(() => { currentId.current = null; poller.current?.stop(); setId(null); setDetail(null); }, []);
  // A session change must not leave the previous user's detail open.
  useEffect(() => close, [request, close]);
  const open = useCallback((orderId: string) => {
    if (currentId.current === orderId) { void poller.current?.refresh(); return; }
    poller.current?.stop(); currentId.current = orderId; setDetail(null); setError(''); setId(orderId);
  }, []);
  const refresh = useCallback(() => poller.current?.refresh() ?? Promise.resolve(), []);
  return { id, detail, error, open, close, refresh, loading: !!id && !detail };
}
