import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConnectorOperation, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';

export const CONNECTOR_LOG_RETENTION_DAYS = 30;
export function connectorLogCutoff(now = new Date()) { return new Date(now.getTime() - CONNECTOR_LOG_RETENTION_DAYS * 86_400_000); }

/** Keep diagnostic fields and provider reasons, omit credentials and binary labels. */
export function connectorAuditValue(value: unknown, secrets: string[] = []): Prisma.InputJsonValue {
  const scrub = (input: unknown): any => {
    if (input === null || input === undefined) return null;
    if (typeof input === 'string') return secrets.filter(Boolean).reduce((text, secret) => text.split(secret).join('[REDACTED]'), input);
    if (typeof input === 'number' || typeof input === 'boolean') return input;
    if (Array.isArray(input)) return input.map(scrub);
    if (typeof input === 'object') return Object.fromEntries(Object.entries(input).map(([key, child]) => [key, /token|authorization|password|secret|api.?key/i.test(key) ? '[REDACTED]' : /base64|encodedLabel|graphicImage|^content$|labelcontent|filecontent/i.test(key) ? '[BINARY OMITTED]' : scrub(child)]));
    return String(input);
  };
  return scrub(value);
}

export function connectorNetworkError(error: unknown, depth = 0): unknown {
  if (depth > 4) return '[nested error omitted]';
  if (!error || typeof error !== 'object') return String(error);
  const value = error as any;
  return { name: value.name ?? null, message: value.message ?? null, code: value.code ?? null, hostname: value.hostname ?? null, address: value.address ?? null, port: value.port ?? null, ...(value.cause ? { cause: connectorNetworkError(value.cause, depth + 1) } : {}), ...(Array.isArray(value.errors) ? { errors: value.errors.map((child: unknown) => connectorNetworkError(child, depth + 1)) } : {}) };
}

@Injectable()
export class ConnectorAuditService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ConnectorAuditService.name);
  private timer?: NodeJS.Timeout;
  private cleaning = false;
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService) {}

  async begin(orderId: string, driverCode: string, operation: ConnectorOperation, request: unknown, secrets: string[] = []) {
    return this.prisma.connectorCallLog.create({ data: { orderId, driverCode, operation, status: 'FAILED', requestPayload: connectorAuditValue(request, secrets), errorMessage: '请求已开始，供应商响应尚未保存；若处理中断请先核查原单' }, select: { id: true } });
  }
  async finish(id: string, success: boolean, httpStatus: number | null, response: unknown, errorMessage?: string, secrets: string[] = []) {
    await this.prisma.connectorCallLog.update({ where: { id }, data: { status: success ? 'SUCCESS' : 'FAILED', httpStatus, responsePayload: response == null ? Prisma.JsonNull : connectorAuditValue(response, secrets), errorMessage: errorMessage ? String(connectorAuditValue(errorMessage, secrets)).slice(0, 2000) : null } });
  }
  onModuleInit() {
    if (this.config.get<string>('DISPATCH_WORKER_ENABLED') === 'false') return;
    void this.cleanup();
    this.timer = setInterval(() => void this.cleanup(), 60 * 60_000);
    this.timer.unref();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  async cleanup(now = new Date()) {
    if (this.cleaning) return;
    this.cleaning = true;
    try {
      const cutoff = connectorLogCutoff(now);
      // Delete only diagnostic rows, in bounded batches. Orders and labels remain intact.
      for (let batch = 0; batch < 20; batch++) {
        const expired = await this.prisma.connectorCallLog.findMany({ where: { createdAt: { lt: cutoff } }, select: { id: true }, orderBy: { createdAt: 'asc' }, take: 1000 });
        if (!expired.length) break;
        await this.prisma.connectorCallLog.deleteMany({ where: { id: { in: expired.map(row => row.id) }, createdAt: { lt: cutoff } } });
        if (expired.length < 1000) break;
      }
    } catch (error) { this.logger.error(`供应商接口日志清理失败：${error instanceof Error ? error.message : String(error)}`); }
    finally { this.cleaning = false; }
  }
}
