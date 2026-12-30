type Charge = { name: string; amount: string; rate?: string };
export type ChargeBreakdown = { total: string | null; items: Charge[] };
type Amount = { cents: bigint; rate?: string };
type ChargeRow = { name: string; due?: Amount; paid?: Amount };

// The detail API returns signed decimal strings. Keep the full precision for display.
function readCents(value: string) {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole + fraction.padEnd(2, '0'));
}

export function displayAmount(cents: bigint | null, currency = '', signed = false) {
  if (cents == null) return '—';
  const absolute = cents < 0n ? -cents : cents;
  const sign = cents < 0n ? '−' : signed && cents > 0n ? '+' : '';
  const prefix = currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : currency;
  const whole = (absolute / 100n).toLocaleString('en-GB');
  return `${sign}${prefix}${whole}.${String(absolute % 100n).padStart(2, '0')}`;
}

export function compareCharges(receivable?: ChargeBreakdown, deducted?: ChargeBreakdown) {
  const due = receivable?.total == null ? null : readCents(receivable.total);
  const paid = deducted?.total == null ? null : readCents(deducted.total);
  const difference = due == null || paid == null ? null : due - paid;
  const lines = new Map<string, ChargeRow>();
  const collect = (side: 'due' | 'paid', items: Charge[]) => {
    for (const item of items) {
      const name = side === 'paid' ? item.name.replace(/^预扣(?!分项差额)/, '') : item.name;
      const row: ChargeRow = lines.get(name) ?? { name };
      row[side] = { cents: (row[side]?.cents ?? 0n) + readCents(item.amount), rate: item.rate };
      lines.set(name, row);
    }
  };
  collect('due', receivable?.items ?? []);
  collect('paid', deducted?.items ?? []);

  // A historical lump sum cannot be allocated to individual fees.
  const incomplete = ['下单预扣', '未分项预扣金额', '未分项应扣金额', '预扣分项差额'].some(name => lines.has(name));
  const rows = Array.from(lines.values(), row => {
    const adjustment = ['对账补扣', '对账退款', '会计确认调整'].includes(row.name);
    const delta = difference == null || incomplete ? null : (row.due?.cents ?? 0n) - (row.paid?.cents ?? 0n);
    return { ...row, adjustment, delta };
  });
  rows.sort((a, b) => Number(a.adjustment) - Number(b.adjustment));
  return { due, paid, difference, incomplete, rows };
}

export function settlementIndicator(difference: bigint | null, confirmed: boolean) {
  if (difference == null) return { label: '待核算', tone: 'neutral' };
  if (difference === 0n) return confirmed ? { label: '已结清', tone: 'settled' } : { label: '无需调整', tone: 'neutral' };
  if (confirmed) return { label: '待核实', tone: 'error' };
  if (difference > 0n) return { label: '预计补扣', tone: 'debit' };
  return { label: '预计退款', tone: 'refund' };
}
