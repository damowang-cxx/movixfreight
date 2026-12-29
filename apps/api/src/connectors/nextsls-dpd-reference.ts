export function nextslsReference(order: { orderNo: string; supplierRouteSnapshot?: unknown }) {
  const snapshot = order.supplierRouteSnapshot as any;
  return String(snapshot?.supplierReference || order.orderNo);
}

export function nextslsIdentity(order: { orderNo: string; supplierRouteSnapshot?: unknown }) {
  const snapshot = order.supplierRouteSnapshot as any;
  return snapshot?.supplierShipmentId ? { shipment_id: String(snapshot.supplierShipmentId) } : { client_reference: nextslsReference(order) };
}
