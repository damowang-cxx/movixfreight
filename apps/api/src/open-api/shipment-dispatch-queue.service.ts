import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { ShipmentDispatchJobStatus, ShipmentStatus } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { createConnection } from 'net';
import { PrismaService } from '../database/prisma.service';
import { ShipmentOperationsService } from '../orders/shipment-operations.service';
import { NextslsRequestError } from '../connectors/nextsls-dpd.connector';
import { isDispatchPaused, ShipmentDispatchPausedError } from '../orders/shipment-dispatch-pause';

type DispatchPayload = { orderId: string };

@Injectable()
export class ShipmentDispatchQueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ShipmentDispatchQueueService.name);
  private queue!: Queue<DispatchPayload>;
  private worker!: Worker<DispatchPayload>;
  private retryTimer?: NodeJS.Timeout;
  private redisUnavailableLogged = false;
  private readonly workerEnabled: boolean;

  constructor(private readonly config: ConfigService, private readonly prisma: PrismaService, private readonly operations: ShipmentOperationsService) {
    this.workerEnabled = this.config.get<string>('DISPATCH_WORKER_ENABLED') !== 'false';
  }

  async onModuleInit() {
    await this.connectIfAvailable();
    this.retryTimer = setInterval(() => { void this.connectIfAvailable(); }, 10_000);
  }

  async onModuleDestroy() {
    if (this.retryTimer) clearInterval(this.retryTimer);
    await this.worker?.close();
    await this.queue?.close();
  }

  async enqueue(orderId: string) {
    await this.connectIfAvailable();
    if (!this.queue) {
      await this.markQueueUnavailable(orderId);
      return false;
    }
    try {
      await this.queue.add('dispatch-shipment', { orderId }, { jobId: orderId, attempts: 1, removeOnComplete: true, removeOnFail: true });
      await this.prisma.shipmentDispatchJob.updateMany({ where: { orderId, status: ShipmentDispatchJobStatus.PENDING }, data: { stage: 'QUEUED', reasonCode: 'QUEUED', publicMessage: '订单已受理，正在等待面单生成', errorMessage: null } });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : '未知队列错误';
      if (!message.includes('already exists')) {
        this.logger.warn(`面单任务将在 Redis 恢复后重新投递：${message}`);
        await this.markQueueUnavailable(orderId, message);
        return false;
      }
      return true;
    }
  }

  private async process(orderId: string) {
    const waiting = await this.prisma.shipmentDispatchJob.findUnique({ where: { orderId }, select: { status: true, stage: true, claimedAt: true, startedAt: true } });
    if (waiting?.status === ShipmentDispatchJobStatus.PENDING && waiting.stage === 'LABEL_WAIT' && (!waiting.claimedAt || waiting.claimedAt <= new Date())) {
      const claim = await this.prisma.shipmentDispatchJob.updateMany({ where: { orderId, status: ShipmentDispatchJobStatus.PENDING, stage: 'LABEL_WAIT', order: { shipmentStatus: ShipmentStatus.GENERATING } }, data: { status: ShipmentDispatchJobStatus.PROCESSING, stage: 'LABEL_POLL', publicMessage: '正在等待供应商生成 DPD 面单' } });
      if (!claim.count) return;
      try {
        const result = await this.operations.pollLabels(orderId);
        if (result.pendingLabels) await this.waitForLabels(orderId, waiting.startedAt ?? new Date());
        else await this.complete(orderId);
      } catch (error) {
        await this.finishFailure(orderId, error, 'LABEL_POLL');
      }
      return;
    }
    const claim = await this.prisma.shipmentDispatchJob.updateMany({ where: { orderId, status: ShipmentDispatchJobStatus.PENDING, order: { shipmentStatus: ShipmentStatus.SUBMITTED } }, data: { status: ShipmentDispatchJobStatus.PROCESSING, stage: 'VALIDATING', reasonCode: 'VALIDATING', publicMessage: '正在校验订单信息', attempts: { increment: 1 }, startedAt: new Date(), claimedAt: new Date(), errorMessage: null } });
    if (claim.count !== 1) return;
    try {
      const result = await this.operations.create(orderId, async (stage) => {
        const active = await this.prisma.shipmentDispatchJob.updateMany({ where: { orderId, status: ShipmentDispatchJobStatus.PROCESSING }, data: { stage, reasonCode: stage, publicMessage: stage === 'VALIDATING' ? '正在校验订单信息' : '正在向供应商生成面单' } });
        if (active.count !== 1) throw new ShipmentDispatchPausedError();
      });
      if (result && 'pendingLabels' in result && result.pendingLabels) { await this.waitForLabels(orderId, new Date()); return; }
      await this.complete(orderId);
    } catch (error) {
      await this.finishFailure(orderId, error);
    }
  }

  private async finishFailure(orderId: string, error: unknown, knownStage?: string) {
    const job = await this.prisma.shipmentDispatchJob.findUnique({ where: { orderId } });
    if (isDispatchPaused(job)) return;
    const order = await this.prisma.order.findUnique({ where: { id: orderId }, select: { shipmentStatus: true } });
    const rejected = error instanceof NextslsRequestError && error.businessRejected;
    const localFailure = error instanceof NextslsRequestError && error.phase !== 'API';
    const unknown = !rejected && (order?.shipmentStatus === ShipmentStatus.UNKNOWN || order?.shipmentStatus === ShipmentStatus.GENERATING && !localFailure);
    const status = unknown ? ShipmentDispatchJobStatus.UNKNOWN : ShipmentDispatchJobStatus.FAILED;
    if (order && [ShipmentStatus.SUBMITTED, ShipmentStatus.GENERATING].includes(order.shipmentStatus as any)) {
      await this.prisma.order.updateMany({ where: { id: orderId, shipmentStatus: order.shipmentStatus }, data: { shipmentStatus: unknown ? ShipmentStatus.UNKNOWN : ShipmentStatus.FAILED } });
    }
    const detail = this.errorDetail(error);
    const stage = knownStage ?? job?.stage;
    const validationFailed = stage === 'VALIDATING';
    const pdfFailure = order?.shipmentStatus === ShipmentStatus.GENERATED;
    const publicMessage = rejected ? `供应商报错：${error.supplierReason}` : pdfFailure
      ? '运单已生成，PDF 处理失败；可再次预览/下载'
      : unknown ? '未知错误：供应商处理结果无法确认，请联系管理员核查，勿重复下单'
        : localFailure ? `面单处理失败：${error.message}`
          : validationFailed ? '订单校验失败，请检查订单信息或查看错误详情' : '下单失败，请查看供应商错误详情';
    await this.prisma.shipmentDispatchJob.updateMany({ where: { orderId, status: ShipmentDispatchJobStatus.PROCESSING }, data: { status, stage: unknown ? 'UNKNOWN' : 'FAILED', reasonCode: rejected ? 'SUPPLIER_REJECTED' : pdfFailure ? 'LABEL_PROCESSING_FAILED' : unknown ? 'SUPPLIER_RESULT_UNKNOWN' : validationFailed ? 'VALIDATION_REJECTED' : 'SHIPMENT_FAILED', publicMessage, errorMessage: detail, completedAt: new Date() } });
    this.logger.warn(`订单 ${orderId} 面单处理结束：${detail}`);
  }

  private async complete(orderId: string) {
    await this.prisma.shipmentDispatchJob.updateMany({ where: { orderId, status: ShipmentDispatchJobStatus.PROCESSING }, data: { status: ShipmentDispatchJobStatus.COMPLETED, stage: 'READY', reasonCode: 'LABEL_READY', publicMessage: '面单已生成，可预览或下载 PDF', errorMessage: null, completedAt: new Date() } });
  }

  private async waitForLabels(orderId: string, startedAt: Date) {
    if (Date.now() - startedAt.getTime() > 24 * 60 * 60_000) {
      await this.prisma.order.updateMany({ where: { id: orderId, shipmentStatus: ShipmentStatus.GENERATING }, data: { shipmentStatus: ShipmentStatus.UNKNOWN } });
      await this.prisma.shipmentDispatchJob.updateMany({ where: { orderId, status: ShipmentDispatchJobStatus.PROCESSING }, data: { status: ShipmentDispatchJobStatus.UNKNOWN, stage: 'UNKNOWN', reasonCode: 'LABEL_TIMEOUT', publicMessage: '供应商已接单但 24 小时未生成末端面单，请人工核查', completedAt: new Date() } });
      return;
    }
    const delay = Date.now() - startedAt.getTime() < 60 * 60_000 ? 30_000 : 5 * 60_000;
    const next = new Date(Date.now() + delay);
    const waiting = await this.prisma.shipmentDispatchJob.updateMany({ where: { orderId, status: ShipmentDispatchJobStatus.PROCESSING, order: { shipmentStatus: ShipmentStatus.GENERATING } }, data: { status: ShipmentDispatchJobStatus.PENDING, stage: 'LABEL_WAIT', reasonCode: 'LABEL_PENDING', publicMessage: '供应商已接单，正在等待 DPD 转单号和面单', errorMessage: null, claimedAt: next } });
    if (waiting.count !== 1) return;
    await this.queue?.add('poll-labels', { orderId }, { jobId: `${orderId}-label-${next.getTime()}`, delay, attempts: 1, removeOnComplete: true, removeOnFail: true });
  }

  private redisConnection() {
    const value = new URL(this.config.get<string>('REDIS_URL') ?? 'redis://127.0.0.1:6379');
    return { host: value.hostname, port: Number(value.port || 6379), ...(value.password ? { password: value.password } : {}) };
  }

  private async connectIfAvailable() {
    if (this.queue) { if (this.workerEnabled) await this.enqueuePending(); return; }
    if (!await this.redisAvailable()) {
      if (!this.redisUnavailableLogged) {
        this.redisUnavailableLogged = true;
        this.logger.warn('Redis 未启动，面单任务将保持待处理；Redis 恢复后会自动投递');
      }
      return;
    }
    const connection = this.redisConnection();
    this.queue = new Queue<DispatchPayload>('open-api-shipment-dispatch', { connection });
    if (this.workerEnabled) {
      this.worker = new Worker<DispatchPayload>('open-api-shipment-dispatch', async (job) => this.process(job.data.orderId), { connection, concurrency: Number(this.config.get<string>('DISPATCH_WORKER_CONCURRENCY') ?? 1) });
      this.worker.on('error', (error) => this.logger.error(`面单任务队列错误：${error.message || String(error)}`));
    }
    this.redisUnavailableLogged = false;
    await this.enqueuePending();
    this.logger.log(this.workerEnabled ? '面单任务队列与 Worker 已连接 Redis' : '面单任务队列已连接 Redis（当前实例不执行 Worker）');
  }

  private async enqueuePending() {
    if (!this.queue) return;
    const pending = await this.prisma.shipmentDispatchJob.findMany({ where: { status: ShipmentDispatchJobStatus.PENDING, OR: [{ stage: { not: 'LABEL_WAIT' } }, { claimedAt: { lte: new Date() } }] }, select: { orderId: true } });
    await Promise.all(pending.map(async (job) => {
      try { await this.queue.add('dispatch-shipment', { orderId: job.orderId }, { jobId: job.orderId, attempts: 1, removeOnComplete: true, removeOnFail: true }); }
      catch (error) { const message = error instanceof Error ? error.message : ''; if (!message.includes('already exists')) this.logger.warn(`待处理面单任务投递失败：${message || '未知错误'}`); }
    }));
  }

  private async markQueueUnavailable(orderId: string, technicalDetail?: string) {
    await this.prisma.shipmentDispatchJob.updateMany({ where: { orderId, status: ShipmentDispatchJobStatus.PENDING }, data: { stage: 'QUEUED', reasonCode: 'QUEUE_UNAVAILABLE', publicMessage: '面单任务正在等待队列服务恢复', errorMessage: technicalDetail ?? 'Redis 队列当前不可用' } });
  }

  private errorDetail(error: unknown) {
    if (error instanceof Error && 'getResponse' in error && typeof (error as any).getResponse === 'function') {
      const response = (error as any).getResponse();
      try { return JSON.stringify(response).slice(0, 2_000); } catch { return error.message; }
    }
    return error instanceof Error ? error.message : '未知供应商错误';
  }

  private async redisAvailable() {
    const connection = this.redisConnection();
    return new Promise<boolean>((resolve) => {
      const socket = createConnection(connection);
      let settled = false;
      const finish = (value: boolean) => { if (!settled) { settled = true; socket.destroy(); resolve(value); } };
      socket.setTimeout(800);
      socket.once('connect', () => finish(true));
      socket.once('error', () => finish(false));
      socket.once('timeout', () => finish(false));
    });
  }
}
