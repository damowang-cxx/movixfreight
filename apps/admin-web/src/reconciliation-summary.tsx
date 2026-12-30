import { Alert } from 'antd';
import { CheckCircleFilled, ClockCircleOutlined, MinusCircleOutlined, WarningOutlined } from '@ant-design/icons';
import { compareCharges, displayAmount, settlementIndicator, type ChargeBreakdown } from './billing-comparison';
import { orderDateTime } from './order-list-filters';

type SummaryProps = {
  order: {
    orderNo: string;
    currency: string;
    customer: { username: string };
    createdAt: string;
    estimatedChargeableKg: string;
  };
  source?: { batch: { originalFilename: string }; lineNo: number; rawData?: { invoiceNumber?: string } };
  charges?: { receivable: ChargeBreakdown; deducted: ChargeBreakdown };
  status?: string;
  quoteError?: string;
  preInvoiceRecalculatedAt?: string;
};

function FeeAmount({ value, currency }: { value?: { cents: bigint; rate?: string }; currency: string }) {
  if (!value) return <span className="charge-empty">—</span>;
  return <>{displayAmount(value.cents, currency)}{value.rate != null && <small>燃油率 {value.rate}%</small>}</>;
}

function Difference({ cents }: { cents: bigint | null }) {
  if (!cents) return <span className="charge-empty">—</span>;
  return <span className={cents > 0n ? 'charge-debit' : 'charge-refund'}>{displayAmount(cents, '', true)}</span>;
}

export function ReconciliationSummary({ order, charges, source, status, quoteError, preInvoiceRecalculatedAt }: SummaryProps) {
  const { currency } = order;
  const { due, paid, difference, incomplete, rows } = compareCharges(charges?.receivable, charges?.deducted);
  const { label, tone } = settlementIndicator(difference, status === 'CONFIRMED');
  const showValue = difference != null && difference !== 0n;
  const estimated = Boolean(preInvoiceRecalculatedAt);
  const sectionTitle = estimated ? '预估费用对比' : '客户结算明细';
  return <>
    <div className="reconciliation-overview">
      <dl className="reconciliation-amounts">
        <div><dt>{estimated ? '重算预估金额' : '应扣金额'}</dt><dd>{displayAmount(due, currency)}</dd></div>
        <div><dt>已扣金额</dt><dd>{displayAmount(paid, currency)}</dd></div>
        <div className={`charge-outcome charge-${tone}`}>
          {showValue ? <>
            <dt>{tone === 'error' && <WarningOutlined />} {estimated ? '预估差额' : label}</dt>
            <dd>{estimated ? displayAmount(difference, currency, true) : displayAmount(difference < 0n ? -difference : difference, currency)}</dd>
          </> : <>
            <dt>{estimated ? '预估差额' : '结算差额'}</dt>
            <dd>{tone === 'settled' ? <CheckCircleFilled /> : difference == null ? <ClockCircleOutlined /> : <MinusCircleOutlined />}{estimated && difference === 0n ? '无差额' : label}</dd>
          </>}
        </div>
      </dl>
      <dl className="reconciliation-meta">
        <div><dt>系统订单</dt><dd>{order.orderNo}</dd></div>
        <div><dt>客户</dt><dd>{order.customer?.username}</dd></div>
        <div><dt>下单预估收费重</dt><dd>{Number(order.estimatedChargeableKg).toLocaleString('zh-CN', { maximumFractionDigits: 3 })} kg</dd></div>
        <div><dt>下单时间（北京）</dt><dd>{orderDateTime(order.createdAt)}</dd></div>
        {preInvoiceRecalculatedAt && <div className="charge-source"><dt>预估重算时间（北京）</dt><dd>{orderDateTime(preInvoiceRecalculatedAt)}</dd></div>}
        {source && <div className="charge-source"><dt>账单来源</dt><dd>
          {source.batch.originalFilename} · 第 {source.lineNo} 行{source.rawData?.invoiceNumber && <> · 发票 {source.rawData.invoiceNumber}</>}
        </dd></div>}
      </dl>
    </div>

    <section className="reconciliation-section">
      <h3>{sectionTitle} <span className="charge-currency">{currency}</span></h3>
      {estimated && <Alert className="reconciliation-estimate-note" type="info" showIcon message="当前仍待供应商账单。以下为重算预估，正式应扣金额以账单核对为准。" />}
      {quoteError && <Alert type="warning" showIcon message={quoteError} />}
      {due == null && !quoteError && <Alert type="info" showIcon message={status ? '暂无应扣明细' : '等待供应商账单'} />}
      {incomplete && <Alert type="info" showIcon message="部分费用缺少分项记录，差额按合计金额展示。" />}
      <div className="charge-table-scroll">
        <table className="charge-table" aria-label={sectionTitle}>
          <thead><tr>
            <th scope="col">费用项目</th><th scope="col">{estimated ? '预估明细' : '应扣明细'}</th><th scope="col">已扣明细</th><th scope="col">费用差额</th>
          </tr></thead>
          <tbody>{rows.map(row => <tr key={row.name} className={row.adjustment ? 'charge-adjustment' : row.delta ? 'charge-changed' : undefined}>
            <th scope="row">{row.name}</th>
            <td><FeeAmount value={row.due} currency={currency} /></td>
            <td><FeeAmount value={row.paid} currency={currency} /></td>
            <td>{row.adjustment ? displayAmount(row.delta, '', true) : <Difference cents={row.delta} />}</td>
          </tr>)}</tbody>
          <tfoot><tr>
            <th scope="row">合计</th><td>{displayAmount(due, currency)}</td><td>{displayAmount(paid, currency)}</td>
            <td>{difference === 0n ? '0.00' : <Difference cents={difference} />}</td>
          </tr></tfoot>
        </table>
      </div>
    </section>
  </>;
}
