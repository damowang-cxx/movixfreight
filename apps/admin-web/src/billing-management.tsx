import { surchargeLabels } from './surcharge-management';
import { billingSurchargeRows } from './billing-surcharges';
import { CheckCircleFilled, DownOutlined, DownloadOutlined, ExclamationCircleFilled, RightOutlined } from '@ant-design/icons';
import { ReconciliationSummary } from './reconciliation-summary';
import { useState } from 'react';
import { Alert, Button, Card, Checkbox, Collapse, Descriptions, Divider, Drawer, Form, Grid, Input, InputNumber, Modal, Select, Space, Table, Tag, Typography, Upload, message } from 'antd';
import { errorText } from './error-dialog';
import { orderDateTime } from './order-list-filters';
import { prepareBillingConfirmation, summarizeBillingConfirmations, recalculateBillingOrdersSequentially, type BillingConfirmation, type BillingRecalculationItem } from './billing-batch';

type BillingContext = {
  data: any;
  request: (path: string, options?: RequestInit) => Promise<Response>;
  refresh: () => Promise<void>;
};

type BatchItem = {
  orderId: string;
  orderNo: string;
  trackingNumber?: string | null;
  status: 'PREPARING' | 'READY' | 'CONFIRMING' | 'CONFIRMED' | 'FAILED' | 'SKIPPED';
  error?: string;
  confirmation?: BillingConfirmation;
};
type BatchReview = {
  id: string;
  phase: 'PREPARING' | 'REVIEW' | 'CONFIRMING' | 'DONE';
  items: BatchItem[];
  note: string;
};

const importsPath = '/admin/v1/billing/imports';
const reconciliationPath = '/admin/v1/billing/reconciliations';
const batchLabels: Record<string, string> = { MATCHED: '已匹配', PARTIALLY_MATCHED: '待核对', APPLIED: '已应用' };
const matchLabels: Record<string, string> = {
  MATCHED: '已匹配', UNMATCHED: '未匹配', CHANNEL_MISMATCH: '连接不一致', ALREADY_RECONCILING: '已有对账记录', APPLIED: '已应用',
};
const reviewLabels: Record<string, string> = {
  AWAITING_INVOICE: '待供应商账单', PENDING_FINANCE_CONFIRMATION: '待会计核对', CONFIRMED: '已出账', REJECTED: '已驳回',
};
const statusColor: Record<string, string> = {
  MATCHED: 'blue', PARTIALLY_MATCHED: 'gold', APPLIED: 'green', UNMATCHED: 'gold', CHANNEL_MISMATCH: 'volcano',
  ALREADY_RECONCILING: 'default', PENDING_FINANCE_CONFIRMATION: 'blue', CONFIRMED: 'green', REJECTED: 'red',
};

function statusTag(value: string, labels: Record<string, string>) {
  return <Tag color={statusColor[value]}>{labels[value] ?? value}</Tag>;
}

function money(value: string | number | null | undefined, currency?: string) {
  if (value == null) return '—';
  const parts = /^(-?\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  const formatted = parts ? `${parts[1]}.${(parts[2] ?? '').padEnd(2, '0')}` : Number(value).toFixed(2);
  return `${currency ?? ''} ${formatted}`.trim();
}

function weight(value: string | number | null | undefined) {
  return value == null ? '—' : `${Number(value).toLocaleString('zh-CN', { maximumFractionDigits: 3 })} kg`;
}

function weightDifference(actual?: string | null, estimated?: string | null) {
  return actual == null || estimated == null ? null : ((Math.round(Number(actual) * 1000) - Math.round(Number(estimated) * 1000)) / 1000);
}

function difference(value: string | number | null | undefined, label: (value: string | number) => string) {
  if (value == null) return '—';
  return <Typography.Text type={Number(value) === 0 ? 'secondary' : 'warning'}>{Number(value) > 0 ? '+' : ''}{label(value)}</Typography.Text>;
}

function costDelta(item: { costComparisonIncomplete?: boolean; costDifference?: string | null; currency?: string }) {
  return item.costComparisonIncomplete ? <Typography.Text type="warning">无法核对</Typography.Text>
    : difference(item.costDifference, value => money(value, item.currency));
}

function orderTimestamp(value?: string) {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—';
}

type SurchargeRow = ReturnType<typeof billingSurchargeRows>[number];

function SurchargeEvidence({ item, currency }: { item: SurchargeRow; currency: string }) {
  return <div className="surcharge-evidence">
    <div>
      <strong>检测依据</strong>
      <div className="surcharge-formula">{item.formula ?? '—'}</div>
      {item.matchedBoxes.length > 0 && <div>命中箱序号　{item.matchedBoxes.join('、')}</div>}
      {item.quantity != null && <div>数量　{item.quantity}</div>}
    </div>
    <div>
      <strong>账单原始名称 / Excel 来源</strong>
      {item.bill.length ? item.bill.map((fee, index) => <div key={index}>
        <div>{fee.label} · {fee.amount == null ? '未列金额' : money(fee.amount, currency)}</div>
        <Typography.Text type="secondary">
          {fee.lineNo != null && <>第 {fee.lineNo} 行　</>}
          {[fee.labelColumn, fee.amountColumn].filter(Boolean).map(column => `${column}${fee.lineNo ?? ''}`).join(' / ')}
        </Typography.Text>
      </div>) : '—'}
    </div>
  </div>;
}

export function SupplierBillsManagement({ data, request, refresh }: BillingContext) {
  const [form] = Form.useForm();
  const [manualForm] = Form.useForm();
  const [notice, noticeHolder] = message.useMessage();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState('');
  const [detail, setDetail] = useState<any>(null);
  const [applying, setApplying] = useState<any>(null);
  const [filter, setFilter] = useState('ALL');
  const carrier = Form.useWatch('supplierId', form);
  const suppliers: any[] = data.billingSuppliers ?? [];
  const fedexSuppliers = suppliers.filter((item) => item.driverCode === 'FEDEX_RELAY');
  const carriers = [...new Map(fedexSuppliers.map((item) => [item.carrierId, { value: item.carrierId, label: item.carrier?.name ?? 'FedEx' }])).values()];
  const connectionOptions = (items: any[]) => items.map((item) => ({
    value: item.id, label: `${item.carrier?.name ?? ''} · ${item.name} (${item.environment})`,
  }));

  const loadDetail = async (id: string) => {
    setDetail(await (await request(`${importsPath}/${id}`)).json());
    setFilter('ALL');
  };
  const openDetail = async (id: string) => {
    try { await loadDetail(id); } catch (error) { notice.error(errorText(error)); }
  };
  const upload = async (value: { supplierId: string; channelId?: string }) => {
    if (!file) { notice.warning('请选择 FedEx .xlsx 账单'); return; }
    setBusy('upload');
    try {
      const body = new FormData();
      body.append('file', file);
      body.append('supplierId', value.supplierId);
      if (value.channelId) body.append('channelId', value.channelId);
      const batch = await (await request(`${importsPath}/fedex`, { method: 'POST', body })).json();
      setFile(null);
      notice.success(`导入 ${batch.totalRows} 票，匹配 ${batch.matchedRows} 票`);
      await refresh();
      await loadDetail(batch.id);
    } catch (error) { notice.error(errorText(error)); } finally { setBusy(''); }
  };
  const saveManual = async (value: any) => {
    setBusy('manual');
    try {
      const connection = suppliers.find((item) => item.id === value.channelId);
      if (!connection) throw new Error('请选择供应商连接');
      const body = {
        ...value, supplierId: connection.carrierId,
        billingPeriodFrom: value.billingPeriodFrom || undefined,
        billingPeriodTo: value.billingPeriodTo || undefined,
        rows: value.rows.map((row: any) => ({
          ...row, lineNo: Number(row.lineNo), currency: value.currency,
          supplierActualWeightKg: row.supplierActualWeightKg || undefined,
          finalChargeableWeightKg: row.finalChargeableWeightKg || undefined,
          rawData: { source: 'manual-standardized-entry', originalLineNo: row.lineNo },
        })),
      };
      const batch = await (await request(importsPath, { method: 'POST', body: JSON.stringify(body) })).json();
      notice.success('账单批次已导入并完成匹配');
      manualForm.resetFields();
      await refresh();
      await loadDetail(batch.id);
    } catch (error) { notice.error(errorText(error)); } finally { setBusy(''); }
  };
  const apply = async () => {
    if (!applying) return;
    setBusy(applying.id);
    try {
      const result = await (await request(`${importsPath}/${applying.id}/apply`, { method: 'POST' })).json();
      setApplying(null);
      setDetail(result);
      setFilter('ALL');
      notice.success(`已应用 ${result.matchedRows} 票，${result.unmatchedRows} 票留在导入批次`);
      await refresh();
    } catch (error) { notice.error(errorText(error)); } finally { setBusy(''); }
  };
  const canApply = (batch: any) => batch.status !== 'APPLIED' && batch.matchedRows > 0;

  return <section className="workspace-panel">
    {noticeHolder}
    <Typography.Title level={2}>供应商账单导入</Typography.Title>
    <Card title="上传 FedEx 账单">
      <Form form={form} layout="vertical" onFinish={upload}>
        <div className="billing-form-grid">
          <Form.Item name="supplierId" label="承运商" rules={[{ required: true, message: '请选择 FedEx 承运商' }]}>
            <Select options={carriers} placeholder="选择 FedEx" onChange={() => form.setFieldValue('channelId', undefined)} />
          </Form.Item>
          <Form.Item name="channelId" label="供应商连接">
            <Select options={connectionOptions(fedexSuppliers.filter((item) => item.carrierId === carrier))} disabled={!carrier} allowClear placeholder="全部 FedEx 连接" />
          </Form.Item>
          <Form.Item label="原始账单（.xlsx）">
            <Upload accept=".xlsx" maxCount={1} fileList={file ? [{ uid: 'invoice', name: file.name, size: file.size }] : []}
              beforeUpload={(selected) => { setFile(selected); return false; }} onRemove={() => setFile(null)}>
              <Button disabled={Boolean(busy)}>选择 Excel 文件</Button>
            </Upload>
          </Form.Item>
        </div>
        {!carriers.length && <Alert type="warning" showIcon message="请先在供应商与渠道中配置 FedEx 连接" />}
        <Button type="primary" htmlType="submit" loading={busy === 'upload'} disabled={!file || !carriers.length}>上传并匹配</Button>
      </Form>
    </Card>
    <Collapse className="billing-manual" items={[{ key: 'manual', label: '手工导入标准账单', children:
      <Form form={manualForm} layout="vertical" initialValues={{ currency: 'EUR', originalFilename: `manual-bill-${new Date().toISOString().slice(0, 10)}.json`, rows: [{ lineNo: 1 }] }} onFinish={saveManual}>
        <div className="billing-form-grid">
          <Form.Item name="channelId" label="供应商连接" rules={[{ required: true }]}><Select showSearch optionFilterProp="label" options={connectionOptions(suppliers)} /></Form.Item>
          <Form.Item name="currency" label="币种"><Select options={[{ value: 'EUR' }, { value: 'GBP' }]} /></Form.Item>
          <Form.Item name="originalFilename" label="批次名" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="billingPeriodFrom" label="账期开始"><Input type="date" /></Form.Item>
          <Form.Item name="billingPeriodTo" label="账期结束"><Input type="date" /></Form.Item>
        </div>
        <Form.List name="rows">{(fields, { add, remove }) => <>
          {fields.map((field) => <div className="billing-row" key={field.key}>
            <div className="billing-form-grid">
              <Form.Item name={[field.name, 'lineNo']} label="行号" rules={[{ required: true }]}><InputNumber min={1} /></Form.Item>
              <Form.Item name={[field.name, 'trackingNumber']} label="承运商运单号"><Input /></Form.Item>
              <Form.Item name={[field.name, 'supplierActualWeightKg']} label="实重 kg"><Input /></Form.Item>
              <Form.Item name={[field.name, 'finalChargeableWeightKg']} label="收费重 kg"><Input /></Form.Item>
              <Form.Item name={[field.name, 'supplierFinalCost']} label="供应商成本" rules={[{ required: true }]}><Input /></Form.Item>
            </div>
            <Button type="link" danger disabled={fields.length === 1} onClick={() => remove(field.name)}>删除此行</Button>
          </div>)}
          <Space><Button onClick={() => add({ lineNo: Math.max(0, ...(manualForm.getFieldValue('rows') ?? []).map((row: any) => Number(row?.lineNo) || 0)) + 1 })}>新增行</Button><Button type="primary" htmlType="submit" loading={busy === 'manual'}>导入并匹配</Button></Space>
        </>}</Form.List>
      </Form>,
    }]} />
    <Divider orientation="left">导入批次</Divider>
    <Table rowKey="id" dataSource={data.bills} pagination={{ pageSize: 10 }} scroll={{ x: 760 }} columns={[
      { title: '来源文件', dataIndex: 'originalFilename' },
      { title: '承运商', render: (_, item: any) => item.supplier?.name },
      { title: '连接', render: (_, item: any) => item.channel?.name ?? '全部连接' },
      { title: '匹配 / 总票数', render: (_, item: any) => `${item.matchedRows} / ${item.totalRows}` },
      { title: '状态', dataIndex: 'status', render: (value) => statusTag(value, batchLabels) },
      { title: '操作', render: (_, item: any) => <Space><Button size="small" onClick={() => void openDetail(item.id)}>查看明细</Button><Button size="small" disabled={!canApply(item)} loading={busy === item.id} onClick={() => setApplying(item)}>应用匹配</Button></Space> },
    ]} />
    <Drawer width="min(980px, 100vw)" open={Boolean(detail)} title={detail?.originalFilename ?? '账单明细'} onClose={() => setDetail(null)}
      extra={detail && <Button type="primary" disabled={!canApply(detail)} loading={busy === detail.id} onClick={() => setApplying(detail)}>应用已匹配账单</Button>}>
      {detail && <>
        <Descriptions size="small" column={{ xs: 1, sm: 2, md: 3 }} items={[
          { key: 'supplier', label: '承运商', children: detail.supplier?.name },
          { key: 'status', label: '状态', children: statusTag(detail.status, batchLabels) },
          { key: 'rows', label: '运单', children: `${detail.matchedRows} 票匹配，${detail.unmatchedRows} 票留在批次` },
        ]} />
        <Select value={filter} onChange={setFilter} options={[{ value: 'ALL', label: '全部明细' }, { value: 'MATCHED', label: '已匹配或已应用' }, { value: 'UNMATCHED', label: '未应用明细' }]} className="billing-filter" />
        <Table rowKey="id" size="small" scroll={{ x: 1120 }} pagination={{ pageSize: 25, showSizeChanger: true }}
          dataSource={detail.lines.filter((item: any) => filter === 'ALL' || (filter === 'MATCHED') === ['MATCHED', 'APPLIED'].includes(item.matchStatus))}
          columns={[
            { title: 'Excel 行', dataIndex: 'lineNo' }, { title: '承运商运单号', dataIndex: 'trackingNumber' },
            { title: '系统订单', render: (_, item: any) => item.order?.orderNo ?? '—' },
            { title: '实重', dataIndex: 'supplierActualWeightKg', render: weight },
            { title: '收费重', dataIndex: 'finalChargeableWeightKg', render: weight },
            { title: '基础运费（折后）', render: (_, item: any) => money(item.feeBreakdown?.baseFreight, item.currency ?? detail.currency) },
            { title: '燃油费', render: (_, item: any) => money(item.feeBreakdown?.fuel, item.currency ?? detail.currency) },
            { title: '附加费', render: (_, item: any) => money(item.feeBreakdown?.surcharges, item.currency ?? detail.currency) },
            { title: '对账金额', render: (_, item: any) => money(item.feeBreakdown?.total ?? item.supplierFinalCost, item.currency ?? detail.currency) },
            { title: '匹配结果', render: (_, item: any) => <>{statusTag(item.matchStatus, matchLabels)}<div>{item.matchMessage}</div></> },
          ]} />
      </>}
    </Drawer>
    <Modal open={Boolean(applying)} title="应用已匹配账单" zIndex={1200} okText="确认应用" cancelText="取消"
      confirmLoading={Boolean(busy)} onOk={() => void apply()} onCancel={() => { if (!busy) setApplying(null); }}>
      将核验 {applying?.matchedRows} 票已匹配明细，并把可应用的账单送入会计对账。客户余额在会计确认后调整。
    </Modal>
  </section>;
}

export function ReconciliationManagement({ data, request, refresh }: BillingContext) {
  const { sm } = Grid.useBreakpoint();
  const [detail, setDetail] = useState<any>(null);
  const [opening, setOpening] = useState('');
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState<'recalculate' | 'estimate' | 'confirm' | 'reopen' | null>(null);
  const [status, setStatus] = useState('ALL');
  const [search, setSearch] = useState('');
  const [customerId, setCustomerId] = useState<string>();
  const [serviceId, setServiceId] = useState<string>();
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [batch, setBatch] = useState<BatchReview | null>(null);
  const [recalculationBatch, setRecalculationBatch] = useState<BillingRecalculationItem[] | null>(null);
  const [recalculating, setRecalculating] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportForm] = Form.useForm();
  const [confirmForm] = Form.useForm();
  const [notice, noticeHolder] = message.useMessage();
  const finalReceivable = Form.useWatch('finalReceivableAmount', confirmForm);
  const order = detail?.order;
  const reconciliation = detail?.reconciliation;
  const source = reconciliation?.sourceLine;
  const raw = source?.rawData;
  const fedex = raw?.source === 'fedex-xlsx';
  const feeBreakdown = detail?.supplierFeeBreakdown;
  const quote = detail?.quote;
  const surchargeRows = billingSurchargeRows(quote, feeBreakdown?.items);
  const weightCalculation = quote?.weightCalculation;
  const hasWeightDetail = ['BILL_AND_CURRENT_SERVICE', 'SUPPLIER_BILL'].includes(weightCalculation?.basis)
    || (Boolean(detail?.preInvoiceRecalculatedAt) && weightCalculation?.basis === 'ORDER');
  const costWarning = detail?.cost?.baseReview?.anomaly || feeBreakdown?.hasMissingAmounts
    || feeBreakdown?.items.some((item: any) => item.category === 'UNKNOWN');
  const pending = reconciliation?.status === 'PENDING_FINANCE_CONFIRMATION';
  const estimateAllowed = Boolean(order && detail.canRecalculateBeforeInvoice);
  const confirmationDifference = /^\d+(\.\d{1,2})?$/.test(finalReceivable ?? '')
    ? (Math.round(Number(finalReceivable) * 100) - Math.round(Number(order?.prechargedAmount ?? 0) * 100)) / 100 : null;

  const load = async (id: string) => setDetail(await (await request(`/admin/v1/billing/reconciliation-orders/${id}`)).json());
  const recalculateBeforeInvoice = async (id: string) =>
    (await request(`/admin/v1/billing/reconciliation-orders/${id}/recalculate`, { method: 'POST' })).json();
  const open = async (id: string, nextAction?: 'reopen') => {
    setOpening(id);
    try { await load(id); if (nextAction) setAction(nextAction); } catch (error) { notice.error(errorText(error)); } finally { setOpening(''); }
  };
  const submit = async (value: any) => {
    if (!action || !order || busy || (action !== 'estimate' && !reconciliation)) return;
    setBusy(true);
    try {
      if (action === 'estimate') {
        await recalculateBeforeInvoice(order.id);
      } else {
        await request(`${reconciliationPath}/${reconciliation.id}/${action}`, { method: 'POST', body: JSON.stringify(value) });
      }
      notice.success(action === 'estimate' ? '已保存预估重算结果' : action === 'recalculate' ? '已保存重算结果'
        : action === 'reopen' ? '已撤销上次结算，打回待会计核对' : '会计已确认，账单已出账');
      setAction(null);
      await load(order.id);
      await refresh();
    } catch (error) { notice.error(errorText(error)); } finally { setBusy(false); }
  };

  const rows = (data.reconciliations ?? []).filter((item: any) => {
    const query = search.trim().toLowerCase();
    const hasDifference = Boolean(item.baseCostAnomaly);
    return (status === 'ALL' || status === item.status || (status === 'DIFFERENCE' && hasDifference))
      && (!customerId || item.customer?.id === customerId)
      && (!serviceId || item.service?.id === serviceId)
      && (!query || [item.carrierTrackingNumber, item.orderNo, item.customer?.username].some((value) => String(value ?? '').toLowerCase().includes(query)));
  });
  const filterOptions = (field: 'customer' | 'service', label: 'username' | 'name') => [
    ...new Map<string, { value: string; label: string }>((data.reconciliations ?? [])
      .filter((item: any) => item[field]?.id)
      .map((item: any) => [item[field].id, { value: item[field].id, label: item[field][label] }])).values(),
  ];
  const confirmableRows = rows.filter((item: any) => item.status === 'PENDING_FINANCE_CONFIRMATION' && item.reconciliationId);
  const canRecalculate = (item: any) => item.canRecalculateBeforeInvoice || (item.status === 'PENDING_FINANCE_CONFIRMATION' && item.reconciliationId);
  const recalculableRows = rows.filter(canRecalculate);
  const selectedRows = recalculableRows.filter((item: any) => selectedKeys.includes(item.id));
  const selectedConfirmableRows = confirmableRows.filter((item: any) => selectedKeys.includes(item.id));
  const exportCustomerBill = async (values: Record<string, string>) => {
    setExportBusy(true);
    try {
      if (!values.customerId && !values.startDate && !values.endDate) throw new Error('请设置日期范围或选择客户');
      if (Boolean(values.startDate) !== Boolean(values.endDate)) throw new Error('请完整填写开始及结束日期');
      const query = new URLSearchParams(Object.entries(values).filter(([, value]) => Boolean(value)));
      const response = await request(`/admin/v1/billing/customer-bills/export?${query}`);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a'); link.href = url;
      link.download = `客户账单-${values.startDate ?? '全部日期'}${values.endDate ? `至${values.endDate}` : ''}.xlsx`;
      document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      notice.success('客户账单已导出'); setExportOpen(false);
    } catch (error) { notice.error(errorText(error)); } finally { setExportBusy(false); }
  };
  const recalculateSelected = async () => {
    if (!selectedRows.length || busy || batch || recalculationBatch) return;
    setBusy(true);
    setRecalculating(true);
    try {
      const results = await recalculateBillingOrdersSequentially(selectedRows, {
        load: async (id) => (await request(`/admin/v1/billing/reconciliation-orders/${id}`)).json(),
        recalculate: async (id) => (await request(`${reconciliationPath}/${id}/recalculate`, { method: 'POST', body: '{}' })).json(),
        recalculateBeforeInvoice,
        progress: setRecalculationBatch,
        errorMessage: errorText,
      });
      setSelectedKeys(results.filter((item) => item.status === 'FAILED').map((item) => item.orderId));
      await refresh();
      if (order?.id) await load(order.id);
    } catch (error) { notice.error(errorText(error)); }
    finally { setRecalculating(false); setBusy(false); }
  };
  const batchWorking = batch?.phase === 'PREPARING' || batch?.phase === 'CONFIRMING';
  const readyConfirmations = (batch?.items ?? []).flatMap((item) => item.status === 'READY' && item.confirmation ? [item.confirmation] : []);
  const batchTotals = summarizeBillingConfirmations(readyConfirmations);
  const anomalousConfirmations = readyConfirmations.filter(item => item.baseCostAnomaly);
  const normalConfirmations = readyConfirmations.filter(item => !item.baseCostAnomaly);
  const prepareBatch = async (entries: any[]) => {
    if (!entries.length || batchWorking) return;
    const items: BatchItem[] = entries.map((item) => ({
      orderId: item.id, orderNo: item.orderNo, trackingNumber: item.carrierTrackingNumber, status: 'PREPARING',
    }));
    setBatch({ id: crypto.randomUUID(), phase: 'PREPARING', items: [...items], note: '' });
    for (let index = 0; index < items.length; index++) {
      try {
        const current = await (await request(`/admin/v1/billing/reconciliation-orders/${items[index].orderId}`)).json();
        items[index] = { ...items[index], status: 'READY', confirmation: prepareBillingConfirmation(current) };
      } catch (error) {
        items[index] = { ...items[index], status: 'FAILED', error: errorText(error) };
      }
      setBatch((current) => current && { ...current, items: [...items] });
    }
    setBatch((current) => current && { ...current, phase: 'REVIEW' });
  };
  const confirmBatch = async (onlyNormal = false) => {
    if (!batch || batch.phase !== 'REVIEW' || !readyConfirmations.length) return;
    const items = [...batch.items];
    const confirmationNote = [batch.note.trim(), `批量确认 ${batch.id}`].filter(Boolean).join('\n');
    setBatch({ ...batch, phase: 'CONFIRMING' });
    for (let index = 0; index < items.length; index++) {
      const confirmation = items[index].confirmation;
      if (items[index].status !== 'READY' || !confirmation) continue;
      if (onlyNormal && confirmation.baseCostAnomaly) { items[index] = { ...items[index], status: 'SKIPPED' }; setBatch(current => current && { ...current, items: [...items] }); continue; }
      items[index] = { ...items[index], status: 'CONFIRMING' };
      setBatch((current) => current && { ...current, items: [...items] });
      try {
        await request(`${reconciliationPath}/${confirmation.reconciliationId}/confirm`, {
          method: 'POST', body: JSON.stringify({ finalReceivableAmount: confirmation.finalReceivableAmount, confirmationNote, expectedCalculatedAmount: confirmation.expectedCalculatedAmount, acknowledgeBaseCostAnomaly: confirmation.baseCostAnomaly }),
        });
        items[index] = { ...items[index], status: 'CONFIRMED' };
      } catch (error) {
        // A lost response can follow a committed transaction. Read the recorded operation before reporting its result.
        const current = await request(`/admin/v1/billing/reconciliation-orders/${confirmation.orderId}`)
          .then((response) => response.json()).catch(() => null);
        items[index] = current?.reconciliation?.status === 'CONFIRMED' && current.reconciliation.confirmationNote === confirmationNote
          ? { ...items[index], status: 'CONFIRMED' }
          : { ...items[index], status: 'FAILED', error: errorText(error) };
      }
      setBatch((current) => current && { ...current, items: [...items] });
    }
    setBatch((current) => current && { ...current, phase: 'DONE' });
    setSelectedKeys(items.filter((item) => item.status === 'FAILED' || item.status === 'SKIPPED').map((item) => item.orderId));
    try {
      await refresh();
      if (order?.id) await load(order.id);
    } catch (error) { notice.error(errorText(error)); }
  };
  const declaredActual = order?.boxes?.length ? order.boxes.reduce((sum: number, box: any) => sum + Number(box.weightKg), 0) : null;
  const comparisons = order ? [
    { key: 'actual', metric: '实重', system: weight(declaredActual), supplier: weight(order.supplierActualWeightKg), delta: difference(weightDifference(order.supplierActualWeightKg, declaredActual), weight) },
    { key: 'chargeable', metric: '收费重（系统重算）', system: detail.systemChargeableWeightKg == null ? '暂无有效重算' : weight(detail.systemChargeableWeightKg), supplier: weight(order.finalChargeableWeightKg), delta: difference(weightDifference(order.finalChargeableWeightKg, detail.systemChargeableWeightKg), weight) },
    ...(detail.cost.components ?? []).map((component: any) => ({
      key: component.key, metric: component.label, system: component.system == null ? (component.key === 'SURCHARGE' ? (surchargeRows.length ? '见附加费明细' : '—') : '无法核对') : money(component.system, detail.cost.systemCurrency),
      supplier: money(component.supplier, source?.currency),
      delta: difference(component.difference, (value) => money(value, source?.currency)),
    })),
    {
      key: 'cost', metric: fedex ? feeBreakdown?.hasMissingAmounts ? '账单未税已列金额（待补全）' : '账单未税费用汇总（供核实）' : '未税成本',
      system: fedex ? '不参与基础运费异常判断' : detail.cost.incomplete ? '无法核对' : money(detail.cost.system, detail.cost.systemCurrency),
      supplier: money(detail.cost.supplier, source?.currency),
      delta: difference(detail.cost.difference, (value) => money(value, source?.currency)),
    },
  ] : [];

  return <section className="workspace-panel reconciliation-panel">
    {noticeHolder}
    <div className="billing-page-title">
      <Typography.Title level={2}>订单对账</Typography.Title>
      <Button icon={<DownloadOutlined />} disabled={busy || Boolean(batch) || Boolean(recalculationBatch)} onClick={() => { exportForm.resetFields(); exportForm.setFieldsValue({ customerId, dateField: 'ORDER', timeZone: 'Asia/Shanghai' }); setExportOpen(true); }}>导出客户账单</Button>
    </div>
    <div className="billing-controls">
      <div className="billing-search">
        <Input.Search allowClear placeholder="搜索运单号、订单号或客户" value={search} disabled={Boolean(batch)} onChange={(event) => { setSearch(event.target.value); setSelectedKeys([]); }} />
        <Select aria-label="按客户筛选账单" allowClear showSearch optionFilterProp="label" placeholder="全部客户"
          value={customerId} disabled={Boolean(batch)} options={filterOptions('customer', 'username')} onChange={(value) => { setCustomerId(value); setSelectedKeys([]); }} />
        <Select aria-label="按服务筛选账单" allowClear showSearch optionFilterProp="label" placeholder="全部服务"
          value={serviceId} disabled={Boolean(batch)} options={filterOptions('service', 'name')} onChange={(value) => { setServiceId(value); setSelectedKeys([]); }} />
        <Select aria-label="按状态筛选账单" value={status} disabled={Boolean(batch)} onChange={(value) => { setStatus(value); setSelectedKeys([]); }} options={[
          { value: 'ALL', label: '全部订单' }, { value: 'AWAITING_INVOICE', label: '待供应商账单' },
          { value: 'PENDING_FINANCE_CONFIRMATION', label: '待会计核对' }, { value: 'DIFFERENCE', label: '基础运费异常' },
          { value: 'CONFIRMED', label: '已出账' },
        ]} />
      </div>
      <Space wrap className="billing-actions">
        <Button disabled={!selectedRows.length || busy || Boolean(batch) || Boolean(recalculationBatch)} onClick={() => void recalculateSelected()}>批量重算（{selectedRows.length}）</Button>
        <Button type="primary" disabled={!selectedConfirmableRows.length || busy || Boolean(batch)} onClick={() => void prepareBatch(selectedConfirmableRows)}>批量确认（{selectedConfirmableRows.length}）</Button>
        <Button disabled={!confirmableRows.length || busy || Boolean(batch)} onClick={() => void prepareBatch(confirmableRows)}>全部确认（{confirmableRows.length}）</Button>
        <Typography.Text type="secondary">全部确认包含当前筛选结果中的所有待核对账单。</Typography.Text>
      </Space>
    </div>
    <Typography.Paragraph type="secondary" className="billing-help">重算按下单时间匹配价格和客户等级。待供应商账单的运单可按下单数据重算预估费用，账单到达并经会计确认后结算。</Typography.Paragraph>
    <Table className="billing-orders" rowKey="id" dataSource={rows} scroll={sm ? { x: 940 } : undefined} pagination={{ pageSize: 15 }}
      rowSelection={{
        fixed: true, columnWidth: 46, selectedRowKeys: selectedRows.map((item: any) => item.id), preserveSelectedRowKeys: true,
        onChange: (keys) => setSelectedKeys(keys.map(String)),
        getCheckboxProps: (item: any) => ({ disabled: busy || Boolean(batch) || !canRecalculate(item) }),
        selections: [
          { key: 'filtered', text: '全选可重算的筛选结果', onSelect: () => setSelectedKeys(recalculableRows.map((item: any) => item.id)) },
          { key: 'clear', text: '清空选择', onSelect: () => setSelectedKeys([]) },
        ],
      }} columns={[
      { title: sm ? '承运商运单号 / 订单号' : '运单信息', className: 'billing-order-number', width: sm ? '20%' : undefined, render: (_, item: any) => <>
        {item.baseCostAnomaly && <ExclamationCircleFilled title={item.baseCostAnomalyReason ?? '基础运费异常，需会计核实'} className="billing-anomaly" />}
        <strong>{item.carrierTrackingNumber ?? item.orderNo}</strong>
        {item.carrierTrackingNumber && <small>{item.orderNo}</small>}
        {!sm && <>
          <small>{item.customer?.username} · {item.service?.name}</small>
          <small>{orderTimestamp(item.createdAt)}</small>
          <small>收费重差额 {difference(weightDifference(item.finalChargeableWeightKg, item.systemChargeableWeightKg), weight)}</small>
          <small>基础成本差额 {costDelta(item)}</small>
        </>}
      </> },
      { title: '客户', responsive: ['sm'], render: (_, item: any) => item.customer?.username },
      { title: '服务', responsive: ['sm'], render: (_, item: any) => item.service?.name },
      { title: '下单时间', responsive: ['sm'], width: 100, dataIndex: 'createdAt', render: orderTimestamp },
      { title: '收费重差额', responsive: ['sm'], width: 92, align: 'right', render: (_, item: any) => difference(weightDifference(item.finalChargeableWeightKg, item.systemChargeableWeightKg), weight) },
      { title: '基础成本差额', responsive: ['sm'], width: 110, align: 'right', render: (_, item: any) => costDelta(item) },
      { title: '状态', responsive: ['sm'], width: 110, align: 'center', dataIndex: 'status', render: (value) => statusTag(value, reviewLabels) },
      { title: sm ? '操作' : '状态与操作', fixed: sm ? 'right' : false, width: sm ? 158 : 108, align: sm ? 'left' : 'center', render: (_, item: any) => <Space size={sm ? 4 : 8} direction={sm ? 'horizontal' : 'vertical'} wrap>
        {!sm && statusTag(item.status, reviewLabels)}
        <Button size="small" disabled={busy || Boolean(batch) || Boolean(opening)} loading={opening === item.id} onClick={() => void open(item.id)}>查看对账</Button>
        {item.status === 'CONFIRMED' && <Button size="small" danger disabled={busy || Boolean(batch) || Boolean(opening)} onClick={() => void open(item.id, 'reopen')}>打回重审</Button>}
      </Space> },
    ]} />
    <Modal title="导出客户账单" open={exportOpen} footer={null} onCancel={() => { if (!exportBusy) setExportOpen(false); }} closable={!exportBusy} maskClosable={!exportBusy}>
      <Typography.Paragraph type="secondary">仅导出已出账、未取消的提单。可只选日期、只选客户，或同时设置；导出范围以本窗口为准。附加费按客户实际收费项目动态增加列。</Typography.Paragraph>
      <Form form={exportForm} layout="vertical" onFinish={exportCustomerBill}>
        <Form.Item name="customerId" label="客户"><Select allowClear showSearch optionFilterProp="label" placeholder="全部客户" options={(data.customers ?? []).map((item: any) => ({ value: item.id, label: item.username }))} /></Form.Item>
        <Space align="start">
          <Form.Item name="startDate" label="开始日期"><Input type="date" /></Form.Item>
          <Form.Item name="endDate" label="结束日期（含当天）"><Input type="date" /></Form.Item>
        </Space>
        <Form.Item name="dateField" label="日期筛选口径" rules={[{ required: true }]}><Select options={[{ value: 'ORDER', label: '下单时间' }, { value: 'CONFIRMED', label: '对账确认时间' }]} /></Form.Item>
        <Form.Item name="timeZone" label="筛选及导出时间的时区" rules={[{ required: true }]}><Select options={[{ value: 'Asia/Shanghai', label: '北京时间' }, { value: 'Europe/Amsterdam', label: '荷兰时间（自动处理夏令时）' }]} /></Form.Item>
        <Button type="primary" htmlType="submit" loading={exportBusy}>导出 Excel</Button>
      </Form>
    </Modal>
    <Modal open={Boolean(recalculationBatch)} width={900} title={recalculating ? '正在批量重算' : '批量重算结果'}
      closable={!recalculating} maskClosable={false} keyboard={!recalculating} onCancel={() => { if (!recalculating) setRecalculationBatch(null); }}
      footer={<Button type="primary" disabled={recalculating} onClick={() => setRecalculationBatch(null)}>完成</Button>}>
      <Typography.Paragraph>成功 {recalculationBatch?.filter((item) => item.status === 'SUCCEEDED').length ?? 0} 票，失败 {recalculationBatch?.filter((item) => item.status === 'FAILED').length ?? 0} 票。每票按原下单时间重算，账户余额保留。失败原因见下方，可核实对应数据或价格配置后重试。</Typography.Paragraph>
      <Table rowKey="orderId" size="small" dataSource={recalculationBatch ?? []} pagination={{ pageSize: 15 }} scroll={{ x: 700 }} columns={[
        { title: '承运商运单号 / 订单号', render: (_, item) => item.trackingNumber ?? item.orderNo },
        { title: '计费时间（下单时间）', dataIndex: 'asOfDate', render: (v) => v ? new Date(v).toLocaleString('zh-CN', { hour12: false }) : '—' },
        { title: '重算应收', render: (_, item) => money(item.calculatedAmount, item.currency) },
        { title: '处理结果', render: (_, item) => <><Tag color={item.status === 'SUCCEEDED' ? 'green' : item.status === 'FAILED' ? 'red' : 'blue'}>{{ PENDING: '等待中', RUNNING: '重算中', SUCCEEDED: '已重算', FAILED: '未完成' }[item.status]}</Tag>{item.error && <div>{item.error}</div>}</> },
      ]} />
    </Modal>
    <Modal open={Boolean(batch)} width={960} title={batch?.phase === 'DONE' ? '批量确认结果' : '批量确认账单'}
      closable={!batchWorking} maskClosable={false} onCancel={() => { if (!batchWorking) setBatch(null); }}
      footer={batch?.phase === 'DONE'
        ? <Button type="primary" onClick={() => setBatch(null)}>完成</Button>
        : <Space><Button disabled={batchWorking} onClick={() => setBatch(null)}>返回核对</Button>
          <Button type="primary" loading={batchWorking} disabled={batch?.phase !== 'REVIEW' || !readyConfirmations.length} onClick={() => void confirmBatch(false)}>
            {anomalousConfirmations.length ? '仍确认全部' : '确认'} {readyConfirmations.length} 票并调整余额
          </Button>
          {anomalousConfirmations.length > 0 && <Button type="primary" disabled={batch?.phase !== 'REVIEW' || !normalConfirmations.length} onClick={() => void confirmBatch(true)}>仅确认无异常提单（{normalConfirmations.length}）</Button>}
          </Space>}>
      <Typography.Paragraph>
        {batch?.phase === 'PREPARING' ? '正在读取每票重算应收。' : batch?.phase === 'DONE'
          ? `已出账 ${batch.items.filter((item) => item.status === 'CONFIRMED').length} 票，未完成 ${batch.items.filter((item) => item.status === 'FAILED').length} 票，跳过异常 ${batch.items.filter((item) => item.status === 'SKIPPED').length} 票。`
          : '最终应收采用系统重算金额。确认后逐票补扣或退款。'}
      </Typography.Paragraph>
      {batch?.phase === 'REVIEW' && <>
        {anomalousConfirmations.length > 0 && <Alert type="warning" showIcon message={`包含 ${anomalousConfirmations.length} 票基础运费异常提单，是否继续？`} description="可返回核实、仍确认全部，或仅确认无异常提单。旺季等账单后补费用本身不作为基础运费异常。" style={{ marginBottom: 12 }} />}
        {batchTotals.map((total) => <Typography.Paragraph key={total.currency}>
          全部提单：{total.currency} 预计补扣 {total.debit}，预计退款 {total.refund}
        </Typography.Paragraph>)}
        {anomalousConfirmations.length > 0 && summarizeBillingConfirmations(normalConfirmations).map(total => <Typography.Paragraph key={`normal-${total.currency}`}>仅无异常提单：{total.currency} 预计补扣 {total.debit}，预计退款 {total.refund}</Typography.Paragraph>)}
        <Form.Item label="确认备注"><Input.TextArea rows={2} value={batch.note} onChange={(event) => setBatch({ ...batch, note: event.target.value })} /></Form.Item>
      </>}
      <Table rowKey="orderId" size="small" dataSource={batch?.items ?? []} scroll={{ x: 740 }} pagination={{ pageSize: 15 }} columns={[
        { title: '承运商运单号 / 订单号', render: (_, item: BatchItem) => item.trackingNumber ?? item.orderNo },
        { title: '已预扣', render: (_, item: BatchItem) => item.confirmation ? money(item.confirmation.prechargedAmount, item.confirmation.currency) : '—' },
        { title: '最终应收', render: (_, item: BatchItem) => <>{item.confirmation ? money(item.confirmation.finalReceivableAmount, item.confirmation.currency) : '—'}{item.confirmation?.baseCostAnomaly && <Tag color="warning">基础运费异常</Tag>}</> },
        { title: '补扣 / 退款', render: (_, item: BatchItem) => !item.confirmation ? '—' : item.confirmation.differenceAmount === '0.00' ? '无需调整'
          : `${item.confirmation.differenceAmount.startsWith('-') ? '退款' : '补扣'} ${item.confirmation.currency} ${item.confirmation.differenceAmount.replace('-', '')}` },
        { title: '处理结果', render: (_, item: BatchItem) => <>
          <Tag color={item.status === 'CONFIRMED' ? 'green' : item.status === 'FAILED' ? 'red' : 'blue'}>{
            { PREPARING: '读取中', READY: '待确认', CONFIRMING: '确认中', CONFIRMED: '已出账', FAILED: '未完成', SKIPPED: '已跳过异常提单' }[item.status]
          }</Tag>{item.error && <div>{item.error}</div>}
        </> },
      ]} />
    </Modal>
    <Drawer width="min(1100px, 100vw)" rootClassName="reconciliation-drawer" open={Boolean(detail)}
      title={<div className="reconciliation-title">
        <span>{order?.carrierTrackingNumber ?? order?.orderNo ?? '对账详情'}</span>
        {statusTag(reconciliation?.status ?? 'AWAITING_INVOICE', reviewLabels)}
      </div>}
      onClose={() => setDetail(null)}
      extra={pending && <Space>
        <Button disabled={busy} onClick={() => setAction('recalculate')}>重算费用</Button>
        <Button disabled={busy} type="primary" onClick={() => { confirmForm.resetFields(); confirmForm.setFieldsValue({ finalReceivableAmount: quote?.total, expectedCalculatedAmount: quote?.total }); setAction('confirm'); }}>会计确认</Button>
      </Space> || (estimateAllowed && <Button type="primary" disabled={busy || Boolean(batch) || Boolean(recalculationBatch)} onClick={() => setAction('estimate')}>重算预估费用</Button>)
        || (reconciliation?.status === 'CONFIRMED' && <Button danger disabled={busy || Boolean(batch)} onClick={() => setAction('reopen')}>打回重审</Button>)}>
      {order && <div key={order.id} className="reconciliation-body">
        <ReconciliationSummary order={order} charges={detail.charges} status={reconciliation?.status}
          source={source} quoteError={detail.quoteError} preInvoiceRecalculatedAt={detail.preInvoiceRecalculatedAt} />

        <section className="reconciliation-section">
          <h3>重量与成本核对
            {detail.cost.baseReview?.difference != null && !detail.cost.baseReview.anomaly &&
              <span className="cost-match"><CheckCircleFilled /> 基础运费一致</span>}
          </h3>
          {costWarning && detail.cost.message && <Alert type="warning" showIcon message={detail.cost.message} />}
          {detail.cost.baseReview?.anomaly && detail.cost.baseReview.reason &&
            detail.cost.baseReview.reason !== detail.cost.message &&
            <Alert type="warning" showIcon message={detail.cost.baseReview.reason} />}
          <Table rowKey="key" size="small" pagination={false} className="review-costs" dataSource={comparisons} columns={[
            { title: '核对项目', dataIndex: 'metric' }, { title: '系统', dataIndex: 'system', align: 'right' },
            { title: source?.batch.supplier.name ?? '供应商', dataIndex: 'supplier', align: 'right' },
            { title: sm ? '供应商 − 系统' : '差异', dataIndex: 'delta', align: 'right' },
          ]} />
          {source && !fedex && <Typography.Paragraph className="reconciliation-check-note">
            手工录入供应商成本 {money(source.supplierFinalCost, source.currency ?? source.batch.currency)}
          </Typography.Paragraph>}
        </section>

        {surchargeRows.length > 0 && <section className="reconciliation-section">
          <h3>附加费核对与结算明细
            {fedex && <span className="surcharge-total">账单附加费合计 {money(feeBreakdown?.surcharges, source.currency)}</span>}
          </h3>
          <Table<SurchargeRow> className="surcharge-table" size="small" rowKey="code" pagination={false}
            dataSource={surchargeRows}
            expandable={{
              columnWidth: 36,
              expandRowByClick: true,
              expandIcon: ({ expanded, onExpand, record }) => <Button
                type="text" size="small" aria-expanded={expanded}
                aria-label={`${expanded ? '收起' : '展开'}${record.name ?? surchargeLabels[record.code] ?? record.code}依据`}
                icon={expanded ? <DownOutlined /> : <RightOutlined />}
                onClick={event => { event.stopPropagation(); onExpand(record, event); }}
              />,
              expandedRowRender: item => <SurchargeEvidence item={item} currency={source?.currency ?? order.currency} />,
            }}
            columns={[
              { title: '费用名称', render: (_, item) => <>
                {item.name ?? surchargeLabels[item.code] ?? item.code}
                {!sm && <small>{item.source}</small>}
              </> },
              { title: '系统成本', dataIndex: 'cost', align: 'right', render: value => money(value, order.currency) },
              { title: '账单成本', dataIndex: 'supplier', align: 'right', render: (value, item) =>
                item.bill.length && value == null ? '未列金额' : money(value, source?.currency) },
              { title: '客户应收', dataIndex: 'price', align: 'right', render: (value, item) =>
                item.source === '已包含偏远费' ? '已含偏远费' : <strong>{money(value, order.currency)}</strong> },
              { title: '结算依据', dataIndex: 'source', align: 'center', responsive: ['sm'], render: value =>
                <Tag bordered={false} color={['账单后补', '按账单金额'].includes(value) ? 'blue' : 'default'}>{value}</Tag> },
            ]} />
        </section>}

        {(hasWeightDetail || fedex || detail.reopenHistory?.length > 0) && <Collapse className="reconciliation-records" items={[
          ...(hasWeightDetail || (fedex && raw.packages?.length) ? [{ key: 'packages', label: '包裹重量明细', children: <>
            {hasWeightDetail && <Descriptions size="small" column={{ xs: 1, sm: 2 }} items={[
              { key: 'actual', label: '本次每箱实重 kg', children: weightCalculation.actualWeightsKg?.join(' / ') },
              { key: 'volume', label: '本次每箱体积重 kg', children: weightCalculation.volumetricWeightsKg?.map((v: string) => Number(v).toFixed(3)).join(' / ') || '—' },
              ...(weightCalculation.supplierPackageChargeableWeightsKg?.some((v: string | null) => v != null) ? [{ key: 'package-billed', label: '每箱账单收费重 kg', children: weightCalculation.supplierPackageChargeableWeightsKg.map((v: string | null) => v ?? '未提供').join(' / ') }] : []),
              ...(weightCalculation.surchargeChargeableWeightsKg?.length ? [{ key: 'package-surcharge', label: '附加费每箱检测收费重 kg', children: weightCalculation.surchargeChargeableWeightsKg.join(' / ') }] : []),
              { key: 'calculated', label: '重算计价收费重 kg', children: quote.calculatedChargeableWeightsKg?.join(' + ') },
            ]} />}
            {fedex && raw.packages?.length > 0 && <Table rowKey="lineNo" size="small" dataSource={raw.packages} pagination={false} scroll={{ x: 480 }} columns={[
              { title: 'Excel 行', dataIndex: 'lineNo' }, { title: '包裹运单号', dataIndex: 'trackingNumber' },
              { title: '实重', dataIndex: 'actualWeightKg', render: weight }, { title: '收费重', dataIndex: 'chargeableWeightKg', render: weight },
            ]} />}
          </> }] : []),
          ...(fedex ? [
            { key: 'charges', label: `基础运费与燃油明细 · 对账合计 ${money(feeBreakdown?.total ?? source.supplierFinalCost, source.currency)}`, children:
              <Table rowKey={(_, index) => String(index)} size="small" pagination={false}
                dataSource={feeBreakdown?.items.filter((item: any) => item.category === 'BASE' || item.category === 'FUEL') ?? []} columns={[
                { title: '费用类别', dataIndex: 'category', render: (value) => (({ BASE: '基础运费', FUEL: '燃油费', SURCHARGE: '附加费', UNKNOWN: '待分类' } as Record<string, string>)[value] ?? value) },
                { title: '费用名称', dataIndex: 'name' }, { title: '账单原始名称', dataIndex: 'label' },
                { title: '金额', dataIndex: 'amount', align: 'right', render: (value) => money(value, source.currency) },
              ]} /> },
            { key: 'original', label: '原始发票记录（税额仅留档）', children: <>
              <Descriptions size="small" column={2} items={[
                { key: 'gross', label: '原始含税金额', children: money(raw.grossAmount, source.currency) },
                { key: 'tax', label: '排除的税额', children: money(feeBreakdown?.excludedTax ?? raw.taxAmount, source.currency) },
              ]} />
              <Table rowKey={(_, index) => String(index)} size="small" pagination={false} dataSource={raw.fees ?? []} columns={[
                { title: '原始费用名称', dataIndex: 'label' },
                { title: '原始金额', dataIndex: 'amount', align: 'right', render: (value) => money(value, source.currency) },
              ]} />
            </> },
          ] : []),
          ...(detail.reopenHistory?.length ? [{ key: 'reopen-history', label: `打回重审记录（最近 ${detail.reopenHistory.length} 次）`,
            children: detail.reopenHistory.map((event: any) => <Typography.Paragraph key={event.id}>
              {new Date(event.createdAt).toLocaleString('zh-CN', { hour12: false })} · {event.snapshot.reason}
              <br /><Typography.Text type="secondary">原确认应收 {money(event.snapshot.previousFinalAmount, order.currency)}，结算余额撤销调整 {money(event.snapshot.previousDifferenceAmount, order.currency)}。</Typography.Text>
            </Typography.Paragraph>),
          }] : []),
        ]} />}
      </div>}
    </Drawer>
    <Modal open={action === 'estimate'} title="重算预估费用" zIndex={1200} okText="重算并保存" cancelText="取消"
      confirmLoading={busy} closable={!busy} maskClosable={!busy} keyboard={!busy}
      onCancel={() => { if (!busy) setAction(null); }} onOk={() => void submit({})}>
      <Typography.Paragraph>计费时间为原下单时间（北京）{orderDateTime(order?.createdAt)}。使用下单时的收费重和箱货数据，按该时点生效的成本、利润、燃油费和附加费配置重算。</Typography.Paragraph>
      <Typography.Paragraph type="secondary">结果作为预估保存，原预扣和账户余额保留。收到供应商账单后仍按账单核对结算。</Typography.Paragraph>
    </Modal>
    <Modal open={action === 'recalculate'} destroyOnHidden title="按当前服务配置重算" zIndex={1200} footer={null} onCancel={() => { if (!busy) setAction(null); }}>
      {order && <Form key={order.id} layout="vertical" initialValues={{
        boxes: order.boxes.map((box: any, index: number) => ({ boxId: box.id, finalChargeableWeightKg: quote?.weightCalculation?.supplierPackageChargeableWeightsKg?.[index] ?? box.finalChargeableWeightKg })),
      }} onFinish={submit}>
        <Typography.Paragraph>计费时间固定为下单时间：{new Date(order.createdAt).toLocaleString('zh-CN', { hour12: false })}。对账运费用账单收费重按成本表进位后计算，附加费逐箱检测；燃油费按下单时刻匹配。原始下单费用快照保留。</Typography.Paragraph>
        {order.service.measurementMethod === 'PER_BOX' ? <Form.List name="boxes">{(fields) => fields.map((field) => <div key={field.key}>
          <Form.Item name={[field.name, 'boxId']} hidden><Input /></Form.Item>
          <Form.Item name={[field.name, 'finalChargeableWeightKg']} label={`${order.boxes[field.name]?.boxNo} · 账单收费重 kg`} rules={[{ required: true }, { pattern: /^\d+(\.\d{1,3})?$/, message: '请输入最多三位小数的重量' }]}><Input inputMode="decimal" readOnly={fedex && quote?.weightCalculation?.supplierPackageChargeableWeightsKg?.[field.name] != null} /></Form.Item>
        </div>)}</Form.List> : <Typography.Paragraph>账单整票收费重{weight(order.finalChargeableWeightKg)}</Typography.Paragraph>}
        <Typography.Paragraph>按当前配置预计使用收费重：{quote?.calculatedChargeableWeightsKg?.join(' + ') ?? '待计算'} kg。</Typography.Paragraph>
        <Button type="primary" htmlType="submit" loading={busy}>保存重算结果</Button>
      </Form>}
    </Modal>
    <Modal open={action === 'confirm'} forceRender title="确认最终应收" zIndex={1200} footer={null} onCancel={() => { if (!busy) setAction(null); }}>
      <Form form={confirmForm} layout="vertical" onFinish={submit}>
        <Typography.Paragraph>已预扣 {money(order?.prechargedAmount, order?.currency)}</Typography.Paragraph>
        <Form.Item name="expectedCalculatedAmount" hidden><Input /></Form.Item>
        {detail?.cost?.baseReview?.anomaly && <><Alert type="warning" showIcon message={detail.cost.baseReview.reason ?? '基础运费异常，需核实'} /><Form.Item name="acknowledgeBaseCostAnomaly" valuePropName="checked" rules={[{ validator: (_, value) => value ? Promise.resolve() : Promise.reject(new Error('请先核实并确认基础运费异常')) }]}><Checkbox>已核实基础运费异常，继续确认</Checkbox></Form.Item></>}
        <Form.Item name="finalReceivableAmount" label="最终应收金额" rules={[{ required: true }, { pattern: /^\d+(\.\d{1,2})?$/, message: '请输入最多两位小数的金额' }]}><Input inputMode="decimal" /></Form.Item>
        {confirmationDifference != null && <Typography.Paragraph>
          {confirmationDifference === 0 ? '余额无需调整' : `确认后${confirmationDifference > 0 ? '补扣' : '退款'} ${money(Math.abs(confirmationDifference), order?.currency)}`}
        </Typography.Paragraph>}
        <Form.Item name="confirmationNote" label="确认备注"><Input.TextArea rows={3} /></Form.Item>
        <Button type="primary" htmlType="submit" loading={busy}>确认并调整余额</Button>
      </Form>
    </Modal>
    <Modal open={action === 'reopen'} destroyOnHidden title="打回重审" zIndex={1200} footer={null} closable={!busy} maskClosable={!busy} onCancel={() => { if (!busy) setAction(null); }}>
      {reconciliation?.status === 'CONFIRMED' && <Form key={`${reconciliation.id}-${reconciliation.confirmedAt}`} layout="vertical" initialValues={{ expectedConfirmedAt: reconciliation.confirmedAt }} onFinish={submit}>
        <Alert type="warning" showIcon message="将撤销上次结算并恢复待会计核对" description="原补扣或退款会通过反向流水撤销，原预扣保留。重审期间不能导出客户账单；核实后可重算并重新确认。" style={{ marginBottom: 16 }} />
        <Typography.Paragraph>提单：{order?.carrierTrackingNumber ?? order?.orderNo} · {order?.customer?.username}</Typography.Paragraph>
        <Typography.Paragraph>原确认应收 {money(reconciliation.finalAmount, order?.currency)}，原预扣 {money(order?.prechargedAmount, order?.currency)}。
          {Number(reconciliation.differenceAmount) === 0 ? ' 本次余额无需调整。' : ` 本次撤销结算将${Number(reconciliation.differenceAmount) > 0 ? '退回余额' : '扣回原退款'} ${money(Math.abs(Number(reconciliation.differenceAmount)), order?.currency)}。`}
        </Typography.Paragraph>
        <Form.Item name="expectedConfirmedAt" hidden><Input /></Form.Item>
        <Form.Item name="reason" label="打回原因" rules={[{ required: true, whitespace: true, message: '请填写打回原因' }, { max: 1000, message: '最多填写1000字' }]}><Input.TextArea rows={3} maxLength={1000} showCount /></Form.Item>
        <Button danger type="primary" htmlType="submit" loading={busy}>打回重审并撤销结算</Button>
      </Form>}
    </Modal>
  </section>;
}
