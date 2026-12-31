import { BadGatewayException, GatewayTimeoutException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { ChannelEnvironment } from '@prisma/client';
import { createHash } from 'crypto';
import { FedexRelayConfig } from '../connectors/fedex-relay.config';
import { FedexRelayConnector, fedexTrackingRequest } from '../connectors/fedex-relay.connector';

const officialHosts = {
  sandbox: 'https://apis-sandbox.fedex.com',
  production: 'https://apis.fedex.com',
} as const;

type OfficialCredentials = NonNullable<ReturnType<FedexRelayConfig['officialTracking']>>;
type CachedToken = { credentialHash: string; token: string; expiresAt: number };
type OfficialStage = 'official-oauth' | 'official-track';

@Injectable()
export class FedexTrackingConnector {
  private readonly tokens = new Map<string, CachedToken>();

  constructor(private readonly config: FedexRelayConfig, private readonly relay: FedexRelayConnector) {}

  async track(profileKey: string, environment: ChannelEnvironment, trackingNumber: string) {
    const mode = environment === 'PRODUCTION' ? 'production' : 'sandbox';
    const credentials = this.config.officialTracking(profileKey, mode);
    if (!credentials) {
      const state = this.config.status(profileKey, true);
      if (!state.configured || state.environment !== mode) {
        throw new ServiceUnavailableException('FedEx 原供应商 profile 未就绪或环境不匹配');
      }
      const token = await this.relay.getAccessToken(profileKey);
      return this.relay.track(token.accessToken, [trackingNumber], profileKey);
    }

    const host = officialHosts[mode];
    const key = `${profileKey}:${mode}`;
    const token = await this.getOfficialToken(key, host, credentials);
    const { status, body } = await this.post(
      `${host}/track/v1/trackingnumbers`,
      'official-track',
      { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'x-locale': 'en_US' },
      JSON.stringify(fedexTrackingRequest([trackingNumber])),
    );
    if (status === 401 && this.tokens.get(key)?.token === token) this.tokens.delete(key);
    if (status < 200 || status >= 300) this.throwUpstream('official-track', status, body);
    if (!Array.isArray(body?.output?.completeTrackResults)) {
      throw new BadGatewayException('FedEx 官方查件返回的轨迹数据格式无效');
    }
    return body;
  }

  private async getOfficialToken(key: string, host: string, credentials: OfficialCredentials) {
    const credentialHash = createHash('sha256').update(JSON.stringify(credentials)).digest('hex');
    const cached = this.tokens.get(key);
    if (cached?.credentialHash === credentialHash && cached.expiresAt > Date.now()) return cached.token;

    const requestedAt = Date.now();
    const { status, body } = await this.post(
      `${host}/oauth/token`,
      'official-oauth',
      { 'Content-Type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
      }),
    );
    if (status < 200 || status >= 300) this.throwUpstream('official-oauth', status, body);
    if (typeof body?.access_token !== 'string' || !body.access_token) {
      throw new BadGatewayException('FedEx 官方 OAuth 响应缺少访问令牌');
    }
    const expiresIn = Number(body.expires_in);
    if (Number.isFinite(expiresIn) && expiresIn > 60) {
      this.tokens.set(key, { credentialHash, token: body.access_token, expiresAt: requestedAt + (expiresIn - 60) * 1000 });
    }
    return body.access_token as string;
  }

  private async post(url: string, stage: OfficialStage, headers: Record<string, string>, body: BodyInit) {
    const signal = AbortSignal.timeout(30_000);
    const operation = stage === 'official-oauth' ? 'FedEx 官方 OAuth' : 'FedEx 官方查件';
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { Accept: 'application/json', ...headers },
        body,
        redirect: 'error',
        signal,
      });
      let payload;
      try {
        payload = await response.json();
      } catch (error) {
        if (signal.aborted) throw error;
      }
      return { status: response.status, body: payload };
    } catch {
      if (signal.aborted) throw new GatewayTimeoutException(`${operation}请求超时`);
      throw new BadGatewayException(`${operation}网络连接失败`);
    }
  }

  private throwUpstream(stage: OfficialStage, status: number, body: any): never {
    const errors = Array.isArray(body?.errors)
      ? body.errors.slice(0, 5).flatMap((error: { code?: unknown } | null) =>
        typeof error?.code === 'string' && /^[A-Z][A-Z0-9._-]{0,79}$/i.test(error.code) ? [{ code: error.code }] : [])
      : [];
    throw new BadGatewayException({ message: 'FedEx 官方接口调用失败', status, stage, errors });
  }
}
