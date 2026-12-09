import { zipSync } from 'fflate';

export type BatchLabelOrder = {
  id: string;
  orderNo: string;
  labels?: Array<{ id: string; trackingNumber?: string | null; box?: { boxNo?: string | null } | null }>;
};

export type BatchLabelFailure = { orderNo: string; labelName: string; reason: string };

const safePart = (value: string) => value.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '_').slice(0, 100) || 'label';

export async function buildLabelArchive(
  orders: BatchLabelOrder[],
  fetchLabel: (order: BatchLabelOrder, label: NonNullable<BatchLabelOrder['labels']>[number]) => Promise<{ bytes: Uint8Array; extension: 'pdf' | 'bin' }>,
) {
  const files: Record<string, Uint8Array> = {};
  const missingOrders: string[] = [];
  const failures: BatchLabelFailure[] = [];
  let exportedCount = 0;
  for (const order of orders) {
    if (!order.labels?.length) { missingOrders.push(order.orderNo); continue; }
    for (const [index, label] of order.labels.entries()) {
      const labelName = label.box?.boxNo || label.trackingNumber || label.id;
      try {
        const { bytes, extension } = await fetchLabel(order, label);
        files[`${safePart(order.orderNo)}/${String(index + 1).padStart(2, '0')}-${safePart(labelName)}.${extension}`] = bytes;
        exportedCount += 1;
      } catch (error) {
        failures.push({ orderNo: order.orderNo, labelName, reason: error instanceof Error ? error.message : String(error) });
      }
    }
  }
  return { archive: exportedCount ? zipSync(files, { level: 0 }) : null, exportedCount, missingOrders, failures };
}
