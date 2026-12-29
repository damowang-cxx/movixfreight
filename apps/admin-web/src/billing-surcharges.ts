type Surcharge = { code: string; name: string; cost: string; price: string; systemCost?: string | null; source?: string; formula?: string; matchedBoxes?: number[]; quantity?: number };
type BillFee = { category: string; code?: string; name: string; label: string; amount: string | null; labelColumn?: string; amountColumn?: string; lineNo?: number };
type Rule = { code: string; enabled: boolean; formula: string };
type Quote = { surchargeItems?: Surcharge[]; surchargeSnapshot?: { rules?: Rule[] }; invoiceSurchargeItems?: Array<{ code: string; source: string }> };

export function billingSurchargeRows(quote: Quote | null | undefined, fees: BillFee[] = []) {
  const items = quote?.surchargeItems ?? [];
  const rules = quote?.surchargeSnapshot?.rules?.filter(rule => rule.enabled) ?? [];
  const billed = fees.filter(fee => fee.category === 'SURCHARGE' && fee.code);
  const codes = new Set([...rules.map(rule => rule.code), ...items.map(item => item.code), ...billed.map(fee => fee.code!)]);
  const sum = (values: string[]) => (values.reduce((total, value) => total + Math.round(Number(value) * 100), 0) / 100).toFixed(2);
  return [...codes].map(code => {
    const charges = items.filter(item => item.code === code);
    const system = charges.filter(item => item.source !== 'INVOICE');
    const bill = billed.filter(fee => fee.code === code);
    const rule = rules.find(rule => rule.code === code);
    const explicitCosts = charges.filter(item => Object.hasOwn(item, 'systemCost'));
    const cost = explicitCosts.length ? explicitCosts.some(item => item.systemCost != null) ? sum(explicitCosts.flatMap(item => item.systemCost != null ? [item.systemCost] : [])) : null : system.length ? sum(system.map(item => item.cost)) : rule ? '0.00' : null;
    const supplier = bill.length && bill.every(fee => fee.amount != null) ? sum(bill.map(fee => fee.amount!)) : null;
    const remoteCovered = !charges.length && quote?.invoiceSurchargeItems?.some(item => item.code === code && item.source === 'SYSTEM');
    return { code, name: charges[0]?.name ?? bill[0]?.name, cost, supplier,
      difference: cost == null || supplier == null ? null : sum([supplier, String(-Number(cost))]),
      price: charges.length ? sum(charges.map(item => item.price)) : remoteCovered ? null : rule ? '0.00' : null,
      source: charges.some(item => item.source === 'INVOICE') ? explicitCosts.some(item => item.systemCost != null) ? '按账单金额' : '账单后补' : charges.some(item => item.source === 'SYSTEM_COST') ? '按系统成本' : remoteCovered ? '已包含偏远费' : system.length ? '系统规则' : rule ? '规则未命中' : '待核实',
      formula: [...new Set(charges.map(item => item.formula).filter(Boolean))].join('\n') || rule?.formula,
      matchedBoxes: [...new Set(charges.flatMap(item => item.matchedBoxes ?? []))],
      quantity: charges.length ? charges.reduce((total, item) => total + (item.quantity ?? 0), 0) : null,
      bill,
    };
  });
}
