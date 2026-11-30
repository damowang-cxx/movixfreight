import type { TrackingResult } from './tracking.mapper';

const MAX_SAMPLES = 40;
const weightKey = /weight|mass|weigh/i;
const valueKey = /^(value|amount|weight|weightKg|weightLbs|mass)$/i;
const unitKeys = ['unitOfMeasurement', 'units', 'unit', 'uom', 'weightUnit'];

export function weightProbeConfig(env: NodeJS.ProcessEnv = process.env, now = new Date()) {
  const orderNos = [...new Set((env.TRACK_WEIGHT_PROBE_ORDER_NOS ?? '').split(',').map(value => value.trim()).filter(Boolean))];
  const untilText = env.TRACK_WEIGHT_PROBE_UNTIL ?? '';
  const until = /(?:Z|[+-]\d\d:\d\d)$/.test(untilText) ? new Date(untilText) : new Date(NaN);
  if (!orderNos.length || orderNos.length > 2 || orderNos.some(value => !/^ORD-[A-Z0-9-]+$/.test(value)) || !Number.isFinite(until.getTime()) || until <= now) return null;
  return { orderNos, until };
}

function selectedResponse(body: any, driverCode: string, trackingNumber: string): unknown {
  if (driverCode === 'FEDEX_RELAY') {
    const groups = body?.output?.completeTrackResults;
    const group = Array.isArray(groups) ? groups.find((item: any) => item?.trackingNumber === trackingNumber || item?.trackResults?.some((result: any) => result?.trackingNumberInfo?.trackingNumber === trackingNumber)) : null;
    return group?.trackResults?.find((result: any) => result?.trackingNumberInfo?.trackingNumber === trackingNumber) ?? group?.trackResults?.[0] ?? null;
  }
  if (driverCode === 'UPS_OFFICIAL') {
    const shipments = body?.trackResponse?.shipment;
    const packages = Array.isArray(shipments) ? shipments.flatMap((shipment: any) => Array.isArray(shipment?.package) ? shipment.package : []) : [];
    return packages.find((item: any) => String(item?.trackingNumber ?? '').toUpperCase() === trackingNumber.toUpperCase()) ?? null;
  }
  if (driverCode === 'DPD_RELAY_UK') return Array.isArray(body?.Tracking) ? body.Tracking : null;
  return null;
}

function unitFrom(value: Record<string, unknown>): string | null {
  for (const key of unitKeys) {
    const unit = value[key];
    if (typeof unit === 'string' && /^[A-Za-z]{1,8}$/.test(unit)) return unit;
    if (unit && typeof unit === 'object' && !Array.isArray(unit)) {
      const code = (unit as Record<string, unknown>).code;
      if (typeof code === 'string' && /^[A-Za-z]{1,8}$/.test(code)) return code;
    }
  }
  return null;
}

export function trackingWeightProbe(body: unknown, driverCode: string, trackingNumber: string, result: TrackingResult) {
  const selected = selectedResponse(body, driverCode, trackingNumber);
  const fields: Array<{ path: string; value: string; unit: string | null }> = [];
  const seen = new WeakSet<object>();
  const walk = (value: unknown, path: string, inWeight: boolean, inheritedUnit: string | null, depth: number) => {
    if (!value || typeof value !== 'object' || depth > 12 || fields.length >= MAX_SAMPLES || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      value.slice(0, 50).forEach((item, index) => walk(item, `${path}[${index}]`, inWeight, inheritedUnit, depth + 1));
      return;
    }
    const record = value as Record<string, unknown>;
    const unit = unitFrom(record) ?? inheritedUnit;
    for (const [key, child] of Object.entries(record)) {
      if (fields.length >= MAX_SAMPLES) break;
      const isWeight = weightKey.test(key);
      const childPath = `${path}.${key}`;
      if ((isWeight || (inWeight && valueKey.test(key))) && (typeof child === 'number' || typeof child === 'string')) {
        const candidate = String(child).trim();
        if (/^\d+(?:\.\d{1,4})?$/.test(candidate) && candidate.length <= 12) fields.push({ path: childPath.slice(0, 220), value: candidate, unit });
      } else if (child && typeof child === 'object') walk(child, childPath, inWeight || isWeight, unit, depth + 1);
    }
  };
  walk(selected, '$', false, null, 0);
  const latestScanAt = result.events.length ? new Date(Math.max(...result.events.map(event => event.occurredAt.getTime()))).toISOString() : null;
  return { matchedResponse: selected !== null, latestScanAt, weightFields: fields };
}
