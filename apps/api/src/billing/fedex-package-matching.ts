import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export type FedExBillPackage = { trackingNumber: string; actualWeightKg?: string | null; chargeableWeightKg?: string | null };
type Box = { id: string; boxNo: string; weightKg: Prisma.Decimal; lengthCm: Prisma.Decimal; widthCm: Prisma.Decimal; heightCm: Prisma.Decimal; carrierTrackingNumber?: string | null; label?: { trackingNumber: string | null } | null };
type ShipmentCall = { requestPayload: unknown; responsePayload: unknown };

function signature(values: unknown[]) {
  try { return values.map(value => new Prisma.Decimal(String(value)).toString()).join('|'); }
  catch { return null; }
}

/** Recover old FedEx shipments from explicit sequence numbers and the recorded
 * request measurements. Excel row order is not an order-to-box relationship. */
export function matchFedExPackages(boxes: Box[], packages: FedExBillPackage[], call?: ShipmentCall | null) {
  const byTracking = new Map(packages.map(item => [item.trackingNumber, item]));
  if (byTracking.size !== packages.length || packages.some(item => !item.trackingNumber)) throw new BadRequestException('账单包裹运单号缺失或重复，请核实');
  const matches = new Map<string, FedExBillPackage>();
  if (boxes.length === 1 && packages.length === 1) { matches.set(boxes[0]!.id, packages[0]!); return matches; }
  const candidates = boxes.map(box => [...new Set([box.carrierTrackingNumber, box.label?.trackingNumber].filter((v): v is string => Boolean(v)))]);
  const unique = (tracking: string) => candidates.filter(values => values.includes(tracking)).length === 1;
  for (const [index, box] of boxes.entries()) {
    const tracking = candidates[index]!.find(value => byTracking.has(value) && unique(value));
    if (tracking) matches.set(box.id, byTracking.get(tracking)!);
  }
  if (matches.size === boxes.length || !call) return matches;
  const request = (call.requestPayload as any)?.requestedShipment?.requestedPackageLineItems;
  const shipments = (call.responsePayload as any)?.output?.transactionShipments;
  if (!Array.isArray(request) || !Array.isArray(shipments)) return matches;
  const sequences = new Map<string, Set<string>>();
  for (const shipment of shipments) {
    const pieces = [...(Array.isArray(shipment?.pieceResponses) ? shipment.pieceResponses : []),
      ...(Array.isArray(shipment?.completedShipmentDetail?.completedPackageDetails) ? shipment.completedShipmentDetail.completedPackageDetails : [])];
    for (const piece of pieces) {
      const sequence = String(piece?.sequenceNumber ?? '');
      if (!/^[1-9]\d*$/.test(sequence)) continue;
      const trackingNumbers = [piece?.trackingNumber, ...(Array.isArray(piece?.trackingIds) ? piece.trackingIds.map((value: any) => value?.trackingNumber) : [])].filter(Boolean).map(String);
      const values = sequences.get(sequence) ?? new Set<string>();
      for (const value of trackingNumbers) values.add(value);
      sequences.set(sequence, values);
    }
  }
  for (const [sequence, trackingNumbers] of sequences) {
    if (trackingNumbers.size !== 1) continue;
    const lines = request.filter(line => String(line?.sequenceNumber ?? '') === sequence);
    if (lines.length !== 1) continue;
    const line = lines[0];
    if (line?.weight?.units !== 'KG' || line?.dimensions?.units !== 'CM') continue;
    const key = signature([line.weight.value, line.dimensions.length, line.dimensions.width, line.dimensions.height]);
    if (!key) continue;
    const eligible = boxes.filter(box => !matches.has(box.id) && signature([box.weightKg, box.lengthCm, box.widthCm, box.heightCm]) === key);
    const tracking = [...trackingNumbers][0]!;
    const item = byTracking.get(tracking);
    if (eligible.length === 1 && item && ![...matches.values()].some(value => value.trackingNumber === tracking)) matches.set(eligible[0]!.id, item);
  }
  return matches;
}
