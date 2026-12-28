import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';

export const NEXTSLS_DPD_DRIVER = 'NEXTSLS_DPD_UK';
export type NextslsServiceCode = '001' | '002';
export type PostcodeServiceRule = { service: NextslsServiceCode; exact?: string; area?: string; from?: number; to?: number };

// DPD's published two-day/Highlands service areas, plus Northern Ireland. The
// supplier may override any outward district in businessConfig. A district is
// matched as letters + the *whole* outward number, never by raw string prefix.
const TWO_DAY_AREAS: Array<[string, number, number]> = [
  ['BT', 0, 99], ['AB', 31, 38], ['AB', 41, 56], ['FK', 17, 21],
  ['HS', 1, 9], ['IV', 1, 63], ['KA', 27, 28], ['KW', 1, 17],
  ['PA', 20, 78], ['PH', 19, 29], ['PH', 30, 44],
  ['PH', 45, 50], ['TR', 21, 25], ['ZE', 1, 3],
];

export const NEXTSLS_DPD_RULE_VERSION = 'dpd-public-two-day-v1';
const GB_POSTCODE = /^(GIR0AA|(?:[A-Z]{1,2}[0-9][0-9A-Z]?[0-9][A-Z]{2}))$/;

export function parsePostcodeOverrides(value: unknown): PostcodeServiceRule[] {
  if (value === undefined || value === null || value === '') return [];
  if (typeof value !== 'string') throw new BadRequestException('DPD 邮编覆盖规则必须为文本');
  const rules = value.split(/[\r\n,;]+/).map(line => line.trim().toUpperCase()).filter(Boolean).map(line => {
    const exact = /^(001|002)\s+EXACT\s+([A-Z0-9 ]+)$/.exec(line);
    if (exact) {
      const postcode = exact[2]!.replace(/\s+/g, '');
      if (!GB_POSTCODE.test(postcode)) throw new BadRequestException(`无效的 DPD 完整邮编规则：${line}`);
      return { service: exact[1] as NextslsServiceCode, exact: postcode };
    }
    const match = /^(001|002)\s+([A-Z]{1,2})(\d{1,2})(?:-(\d{1,2}))?$/.exec(line);
    if (!match) throw new BadRequestException(`无效的 DPD 邮编覆盖规则：${line}；格式为 002 AB31-38`);
    const from = Number(match[3]); const to = Number(match[4] ?? match[3]);
    if (to < from) throw new BadRequestException(`DPD 邮编范围倒置：${line}`);
    return { service: match[1] as NextslsServiceCode, area: match[2]!, from, to };
  });
  const keys = rules.map(rule => rule.exact ? `EXACT:${rule.exact}` : `RANGE:${rule.area}:${rule.from}:${rule.to}`);
  if (new Set(keys).size !== keys.length) throw new BadRequestException('DPD 邮编覆盖规则包含重复邮区或完整邮编');
  return rules;
}

export function resolveNextslsDpdService(postcode: string, overrides: unknown = '') {
  const normalized = String(postcode ?? '').toUpperCase().replace(/\s+/g, '');
  if (!GB_POSTCODE.test(normalized)) throw new BadRequestException('请输入有效的英国邮编，以选择 DPD 英国服务');
  const outward = normalized.slice(0, -3);
  const match = /^([A-Z]{1,2})(\d{1,2})[A-Z]?$/.exec(outward);
  const parsed = parsePostcodeOverrides(overrides);
  const checksum = createHash('sha256').update(`${NEXTSLS_DPD_RULE_VERSION}\n${String(overrides ?? '')}`).digest('hex').slice(0, 12);
  const exactOverride = parsed.find(rule => rule.exact === normalized);
  if (exactOverride) return { serviceCode: exactOverride.service, ruleVersion: checksum, matchedRule: `OVERRIDE:${exactOverride.service} ${normalized}` };
  if (!match) return { serviceCode: '001' as const, ruleVersion: checksum, matchedRule: 'DEFAULT' };
  const area = match[1]!; const district = Number(match[2]);
  const override = parsed.filter(rule => rule.exact === normalized || rule.area === area && district >= rule.from! && district <= rule.to!).sort((a, b) => a.exact ? -1 : b.exact ? 1 : (a.to! - a.from!) - (b.to! - b.from!))[0];
  if (override) return { serviceCode: override.service, ruleVersion: checksum, matchedRule: `OVERRIDE:${override.service} ${override.exact ?? `${override.area}${override.from}-${override.to}`}` };
  const remote = TWO_DAY_AREAS.some(([prefix, from, to]) => prefix === area && district >= from && district <= to);
  return { serviceCode: remote ? '002' as const : '001' as const, ruleVersion: checksum, matchedRule: remote ? `${NEXTSLS_DPD_RULE_VERSION}:${outward}` : 'DEFAULT' };
}
