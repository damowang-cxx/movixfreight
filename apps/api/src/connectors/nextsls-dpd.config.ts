import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';

export type NextslsDpdProfile = {
  enabled: boolean;
  environment: 'sandbox' | 'production';
  baseUrl: string;
  token: string;
  labelHosts?: string[];
  shipper: { name: string; company?: string; telephone?: string; mobile?: string; address1: string; address2?: string; city: string; state?: string; postcode: string; email?: string };
};

@Injectable()
export class NextslsDpdConfig {
  constructor(private readonly config: ConfigService) {}
  private profiles(): Record<string, NextslsDpdProfile> {
    const file = resolve(process.cwd(), this.config.get<string>('CONNECTOR_CONFIG_PATH') ?? '../../config/connectors.local.json');
    if (!existsSync(file)) return {};
    try {
      const profiles = JSON.parse(readFileSync(file, 'utf8'))?.nextslsDpd?.profiles;
      return profiles && typeof profiles === 'object' && !Array.isArray(profiles) ? profiles : {};
    } catch { throw new ServiceUnavailableException('接口配置文件不是有效 JSON'); }
  }
  status(code: string) {
    const p = this.profiles()[code];
    const missing: string[] = [];
    if (!p) missing.push(`nextslsDpd.profiles.${code}`);
    if (!p?.token?.trim() || p.token.startsWith('填写')) missing.push('token');
    for (const key of ['name', 'address1', 'city', 'postcode'] as const) if (!p?.shipper?.[key]?.trim() || p.shipper[key].startsWith('填写')) missing.push(`shipper.${key}`);
    if (!['sandbox', 'production'].includes(p?.environment ?? '')) missing.push('environment');
    if (p?.labelHosts && (!Array.isArray(p.labelHosts) || p.labelHosts.some(host => typeof host !== 'string' || !/^[a-z0-9.-]+$/.test(host) || host.includes('..')))) missing.push('labelHosts');
    try { const url = new URL(p?.baseUrl ?? ''); if (url.origin !== 'https://dfscom.nextsls.com' || url.pathname !== '/' || url.username || url.password || url.search || url.hash) missing.push('baseUrl（须为 https://dfscom.nextsls.com）'); }
    catch { missing.push('baseUrl'); }
    return { configured: Boolean(p?.enabled && !missing.length), enabled: p?.enabled === true, environment: p?.environment ?? null, missing };
  }
  connection(code: string, environment: string) {
    const status = this.status(code);
    if (!status.configured) throw new ServiceUnavailableException(`新智慧 DPD 连接未就绪：${status.missing.join('、') || '配置未启用'}`);
    const p = this.profiles()[code]!;
    if (p.environment.toUpperCase() !== environment.toUpperCase()) throw new ServiceUnavailableException('新智慧 DPD 配置环境与供应商不匹配');
    return p;
  }
  accountFingerprint(p: NextslsDpdProfile) { return createHash('sha256').update(JSON.stringify([p.environment, p.baseUrl, p.token, p.shipper])).digest('hex'); }
}
