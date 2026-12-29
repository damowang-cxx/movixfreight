import { Injectable } from '@nestjs/common';
import type { NextslsDpdProfile } from './nextsls-dpd.config';
import { ConnectorAuditService, connectorAuditValue, connectorNetworkError } from './connector-audit.service';

export class NextslsRequestError extends Error {
  constructor(message: string, readonly status: number | null = null, readonly body: unknown = null, readonly phase: 'API' | 'LABEL_DOWNLOAD' | 'LOCAL' = 'API') { super(message); }
  get businessRejected() { return this.phase === 'API' && ([0, '0'].includes((this.body as any)?.status) || (this.body as any)?.data?.shipment?.status === 'cancelled'); }
  get supplierReason() { return this.businessRejected ? (this.body as any)?.data?.shipment?.status === 'cancelled' ? '供应商订单已取消，未返回取消原因' : String((this.body as any)?.info || '供应商拒绝请求，未提供原因') : null; }
}

export type NextslsCallContext = { orderId: string };

@Injectable()
export class NextslsDpdConnector {
  constructor(private readonly audit?: ConnectorAuditService) {}
  async post(profile: NextslsDpdProfile, path: 'create' | 'get_labels' | 'get_info' | 'get_tracking' | 'void', body: unknown, context?: NextslsCallContext) {
    const url = new URL(`/api/v5/shipment/${path}`, profile.baseUrl);
    const serializedBody = JSON.stringify(body);
    const operation = path === 'create' ? 'CREATE_SHIPMENT' : path === 'void' ? 'CANCEL_SHIPMENT' : path === 'get_tracking' ? 'TRACK_SHIPMENT' : 'QUERY_SHIPMENT';
    const entry = context && this.audit ? await this.audit.begin(context.orderId, 'NEXTSLS_DPD_UK', operation, { method: 'POST', url: url.toString(), headers: { Authorization: '[REDACTED]', 'Content-Type': 'application/json' }, payload: serializedBody ? JSON.parse(serializedBody) : null }, [profile.token]) : null;
    let httpStatus: number | null = null; let responseBody: unknown = null;
    try {
      const response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${profile.token}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: serializedBody, redirect: 'error', signal: AbortSignal.timeout(20_000) });
      httpStatus = response.status;
      const raw = await response.text();
      try { responseBody = JSON.parse(raw); } catch { responseBody = connectorAuditValue({ rawText: raw }, [profile.token]); throw new NextslsRequestError(`新智慧 ${path} 返回非 JSON，结果未知`, response.status, responseBody); }
      responseBody = connectorAuditValue(responseBody, [profile.token]);
      if (!response.ok || Number((responseBody as any)?.status) !== 1) throw new NextslsRequestError(`新智慧 ${path}：${String((responseBody as any)?.info || '未知错误：供应商未提供明确处理结果')}`, response.status, responseBody);
      if (entry) await this.audit!.finish(entry.id, true, httpStatus, responseBody, undefined, [profile.token]);
      return { status: response.status, body: responseBody as any };
    } catch (error) {
      const failure = error instanceof NextslsRequestError ? error : new NextslsRequestError(`新智慧 ${path} 未知错误：${String(connectorAuditValue(error instanceof Error ? error.message : error, [profile.token]))}`, httpStatus, responseBody);
      if (entry) await this.audit!.finish(entry.id, false, httpStatus, responseBody ?? { networkError: connectorNetworkError(error) }, failure.message, [profile.token]);
      throw failure;
    }
  }

  async label(profile: NextslsDpdProfile, value: string, context?: NextslsCallContext) {
    const url = new URL(value);
    if (url.protocol === 'http:' && url.hostname === 'mw.nextsls.com') url.protocol = 'https:';
    const allowedHosts = ['dfscom.nextsls.com', 'mw.nextsls.com', ...(profile.labelHosts ?? [])];
    if (url.protocol !== 'https:' || url.username || url.password || url.port && url.port !== '443' || !allowedHosts.includes(url.hostname)) throw new NextslsRequestError('面单 URL 未获允许，请核查连接配置 labelHosts', null, null, 'LOCAL');
    const entry = context && this.audit ? await this.audit.begin(context.orderId, 'NEXTSLS_DPD_UK', 'QUERY_SHIPMENT', { method: 'GET', url: url.toString(), phase: 'LABEL_DOWNLOAD' }) : null;
    let httpStatus: number | null = null;
    try {
      const response = await fetch(url, { headers: url.hostname === 'dfscom.nextsls.com' ? { Authorization: `Bearer ${profile.token}` } : {}, redirect: 'error', signal: AbortSignal.timeout(20_000) });
      httpStatus = response.status;
      if (!response.ok) throw new NextslsRequestError(`面单下载失败：HTTP ${response.status}`, response.status, null, 'LABEL_DOWNLOAD');
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > 10_000_000 || bytes.subarray(0, 5).toString() !== '%PDF-') throw new NextslsRequestError('面单不是有效 PDF 或超过 10MB', response.status, null, 'LABEL_DOWNLOAD');
      if (entry) await this.audit!.finish(entry.id, true, httpStatus, { contentType: response.headers.get('content-type'), byteLength: bytes.length });
      return bytes;
    } catch (error) {
      if (entry) await this.audit!.finish(entry.id, false, httpStatus, { networkError: connectorNetworkError(error) }, error instanceof Error ? error.message : String(error), [profile.token]);
      throw error;
    }
  }
}
