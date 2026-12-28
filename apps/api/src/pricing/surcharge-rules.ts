import { Prisma } from '@prisma/client';

export const surchargeNames = { AHS_WEIGHT: '超重附加费', AHS_DIMENSION: '超标尺寸附加费', OVERSIZE: '超长／超大尺寸附加费' };
export type SurchargeRule = { code: keyof typeof surchargeNames; enabled: boolean; formula: string; unit: 'PER_BOX' | 'PER_SHIPMENT'; cost: string; price: string; levelPrices: Record<string, string> };
export type Variables = Record<'weight' | 'length' | 'width' | 'height' | 'actual_volume' | 'volume' | 'chargeable_weight', string>;
const variables = ['weight', 'length', 'width', 'height', 'actual_volume', 'volume', 'chargeable_weight'];
type Value = Prisma.Decimal | boolean;

// A bounded parser, never JavaScript evaluation. Arithmetic precedes comparisons,
// comparisons precede and, and precedes or. Parentheses support both value types.
export function evaluateFormula(formula: string, values: Variables): boolean {
  const tokens = formula.trim().split(/\s+/);
  if (!formula.trim() || tokens.length > 200) throw new Error('公式不能为空，且最多 200 个有效值');
  for (const token of tokens) if (!/^(?:\d+(?:\.\d+)?|\{[a-z_]+\}|and|or|>=|<=|==|>|<|\+|-|\*|\/|\(|\))$/.test(token)) throw new Error(`无效有效值 ${token}，请用空格隔开`);
  let pos = 0;
  const number = (value: Value) => { if (typeof value === 'boolean') throw new Error('算术和比较运算需要数字'); return value; };
  const bool = (value: Value) => { if (typeof value !== 'boolean') throw new Error('公式必须返回比较结果'); return value; };
  function atom(): Value {
    const token = tokens[pos++];
    if (token === '(') { const result = or(); if (tokens[pos++] !== ')') throw new Error('括号不匹配'); return result; }
    if (token === '-') return number(atom()).negated();
    if (token?.startsWith('{')) { const key = token.slice(1, -1); if (!variables.includes(key)) throw new Error(`未知变量 ${token}`); const value = new Prisma.Decimal(values[key as keyof Variables]); if (!value.isFinite()) throw new Error('变量必须为有限数字'); return value; }
    if (!token || !/^\d+(\.\d+)?$/.test(token)) throw new Error('缺少数字或变量');
    return new Prisma.Decimal(token);
  }
  function product(): Value { let value = atom(); while (['*', '/'].includes(tokens[pos])) { const op = tokens[pos++]; const right = number(atom()); if (op === '/' && right.isZero()) throw new Error('公式不能除以零'); value = op === '*' ? number(value).mul(right) : number(value).div(right); } return value; }
  function sum(): Value { let value = product(); while (['+', '-'].includes(tokens[pos])) { const op = tokens[pos++]; const right = number(product()); value = op === '+' ? number(value).plus(right) : number(value).minus(right); } return value; }
  function comparison(): Value { const left = sum(); const op = tokens[pos]; if (!['>', '>=', '<', '<=', '=='].includes(op)) return left; pos++; const a = number(left); const b = number(sum()); return op === '>' ? a.gt(b) : op === '>=' ? a.gte(b) : op === '<' ? a.lt(b) : op === '<=' ? a.lte(b) : a.eq(b); }
  function and(): Value { let value = comparison(); while (tokens[pos] === 'and') { pos++; const right = comparison(); const a = bool(value); const b = bool(right); value = a && b; } return value; }
  function or(): Value { let value = and(); while (tokens[pos] === 'or') { pos++; const right = and(); const a = bool(value); const b = bool(right); value = a || b; } return value; }
  const result = bool(or()); if (pos !== tokens.length) throw new Error(`公式存在多余内容 ${tokens[pos]}`); return result;
}

export function validateRules(input: unknown): SurchargeRule[] {
  if (!Array.isArray(input) || input.length > 3) throw new Error('最多配置三种附加费');
  const used = new Set<string>();
  const price = (value: unknown) => { if (typeof value !== 'string' || !/^\d{1,10}(\.\d{1,2})?$/.test(value)) throw new Error('金额必须为非负数字，最多两位小数'); return new Prisma.Decimal(value).toFixed(2); };
  return input.map((rule) => {
    if (!rule || !Object.hasOwn(surchargeNames, rule.code) || used.has(rule.code)) throw new Error('附加费类型无效或重复');
    used.add(rule.code);
    if (typeof rule.enabled !== 'boolean' || !['PER_BOX', 'PER_SHIPMENT'].includes(rule.unit) || typeof rule.formula !== 'string' || rule.formula.length > 5000) throw new Error('附加费配置无效');
    const lines = rule.formula.trim().split(/\r?\n/).map((line: string) => line.trim()).filter(Boolean);
    if (!lines.length || lines.length > 20) throw new Error('每种附加费需要 1 至 20 行公式');
    for (const line of lines) evaluateFormula(line, Object.fromEntries(variables.map((key) => [key, '1'])) as Variables);
    if (!rule.levelPrices || typeof rule.levelPrices !== 'object' || Array.isArray(rule.levelPrices)) throw new Error('客户等级报价无效');
    const levelPrices = Object.fromEntries(Object.entries(rule.levelPrices).map(([id, amount]) => [id, price(amount)]));
    return { code: rule.code, enabled: rule.enabled, unit: rule.unit, formula: lines.join('\n'), cost: price(rule.cost), price: price(rule.price), levelPrices };
  });
}

export function calculateSurcharges(rules: SurchargeRule[], boxes: Variables[], levelId?: string) {
  return rules.filter((rule) => rule.enabled).flatMap((rule) => {
    const matches = boxes.flatMap((box, index) => rule.formula.split('\n').some((line) => evaluateFormula(line, box)) ? [index + 1] : []);
    if (!matches.length) return [];
    const quantity = rule.unit === 'PER_BOX' ? matches.length : 1;
    const unitPrice = (levelId && rule.levelPrices[levelId]) ?? rule.price;
    return [{ code: rule.code, name: surchargeNames[rule.code], formula: rule.formula, unit: rule.unit, matchedBoxes: matches, quantity, unitCost: rule.cost, unitPrice, levelId: levelId ?? null,
      cost: new Prisma.Decimal(rule.cost).mul(quantity).toFixed(2), price: new Prisma.Decimal(unitPrice).mul(quantity).toFixed(2) }];
  });
}
