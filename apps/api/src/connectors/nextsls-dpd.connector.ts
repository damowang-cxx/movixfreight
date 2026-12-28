import { Injectable } from '@nestjs/common';
import type { NextslsDpdProfile } from './nextsls-dpd.config';

export class NextslsRequestError extends Error {
  constructor(message: string, readonly status: number | null = null, readonly body: unknown = null) { super(message); }
}

@Injectable()
export class NextslsDpdConnector {
  async post(profile: NextslsDpdProfile, path: 'create' | 'get_labels' | 'get_info' | 'get_tracking' | 'void', body: unknown) {
    const url = new URL(`/api/v5/shipment/${path}`, profile.baseUrl);
    let response: Response;
    try { response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${profile.token}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(20_000) }); }
    catch (error) { throw new NextslsRequestError(`新智慧 ${path} 网络结果未知：${error instanceof Error ? error.message : String(error)}`); }
    const raw = await response.text();
    let data: any;
    try { data = JSON.parse(raw); } catch { throw new NextslsRequestError(`新智慧 ${path} 返回非 JSON`, response.status); }
    if (!response.ok || data?.status !== 1) throw new NextslsRequestError(`新智慧 ${path} 拒绝：${String(data?.info ?? response.status).slice(0, 250)}`, response.status, data);
    return { status: response.status, body: data };
  }

  async label(profile: NextslsDpdProfile, value: string) {
    const url = new URL(value);
    const allowedHosts = ['dfscom.nextsls.com', ...(profile.labelHosts ?? [])];
    if (url.protocol !== 'https:' || url.username || url.password || !allowedHosts.includes(url.hostname)) throw new NextslsRequestError('供应商面单 URL 域名未获允许，需管理员核查并在连接配置 labelHosts 中加入该域名');
    const response = await fetch(url, { headers: url.hostname === 'dfscom.nextsls.com' ? { Authorization: `Bearer ${profile.token}` } : {}, redirect: 'error', signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new NextslsRequestError(`下载面单失败：HTTP ${response.status}`, response.status);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 10_000_000 || bytes.subarray(0, 5).toString() !== '%PDF-') throw new NextslsRequestError('面单不是有效 PDF 或超过 10MB');
    return bytes;
  }
}
