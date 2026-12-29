import { ConflictException } from '@nestjs/common';

export const DISPATCH_PAUSE_REASON = 'MANUALLY_PAUSED';
export const DISPATCH_PAUSE_MESSAGE = '面单任务已由管理员暂停，供应商结果待核查，请勿重复提单';

export function isDispatchPaused(job: { reasonCode?: string | null } | null | undefined) {
  return job?.reasonCode === DISPATCH_PAUSE_REASON;
}

export function canPauseDispatch(order: { shipmentStatus: string; labels: unknown[]; dispatchJob: { status: string; stage?: string | null; reasonCode?: string | null } | null }) {
  return !order.labels.length && ['SUBMITTED', 'GENERATING', 'UNKNOWN'].includes(order.shipmentStatus)
    && !!order.dispatchJob && ['PENDING', 'PROCESSING'].includes(order.dispatchJob.status) && !isDispatchPaused(order.dispatchJob)
    && (order.shipmentStatus !== 'GENERATING' || order.dispatchJob.status === 'PROCESSING' || ['LABEL_WAIT', 'LABEL_POLL'].includes(order.dispatchJob.stage ?? ''));
}

export class ShipmentDispatchPausedError extends ConflictException {
  constructor() { super('面单任务已暂停或状态已改变，停止本次自动处理，请核查原单'); }
}
