import type { TrackingResult, TrackingStatus } from '../tracking/tracking.mapper';

const statusOf = (value: unknown): TrackingStatus => {
  const code = String(value ?? '').toLowerCase();
  if (code === 'delivered') return 'DELIVERED';
  if (code === 'returned') return 'RETURNED';
  if (code === 'cancelled') return 'EXCEPTION';
  if (code === 'in_transit' || code === 'picked') return 'IN_TRANSIT';
  if (code === 'ready') return 'LABEL_CREATED';
  return 'UNKNOWN';
};

export function mapNextslsDpdTracking(body: any, requestedNumber: string): TrackingResult {
  const shipment = body?.data?.shipment;
  const code = String(shipment?.status ?? '').toLowerCase();
  const traces: any[] = Array.isArray(shipment?.traces) ? shipment.traces : [];
  const events = traces.flatMap(trace => {
    const time = typeof trace.time === 'number' || /^\d{10}$/.test(String(trace.time ?? '')) ? new Date(Number(trace.time) * 1000) : new Date(String(trace.time ?? ''));
    if (Number.isNaN(time.getTime())) return [];
    const description = String(trace.info ?? '').trim() || 'DPD 扫描';
    return [{ occurredAt: time, status: statusOf(description), carrierStatusCode: description.slice(0, 100), description, city: String(trace.location ?? '').trim() || null, state: null, countryCode: null }];
  });
  return { trackingNumber: requestedNumber, status: statusOf(code), carrierStatusCode: code || null, carrierDescription: null, events };
}
