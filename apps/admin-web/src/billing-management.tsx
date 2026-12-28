import { useState } from 'react';
import { Alert, Button, Card, Collapse, Descriptions, Divider, Drawer, Form, Input, InputNumber, Modal, Select, Space, Table, Tag, Typography, Upload, message } from 'antd';
import { errorText } from './error-dialog';

type BillingContext = {
  data: any;
  request: (path: string, options?: RequestInit) => Promise<Response>;
  refresh: () => Promise<void>;
};

const importsPath = '/admin/v1/billing/imports';
const reconciliationPath = '/admin/v1/billing/reconciliations';
const batchLabels: Record<string, string> = { MATCHED: '已匹配', PARTIALLY_MATCHED: '待核对', APPLIED: '已应用' };
const matchLabels: Record<string, string> = {
  MATCHED: '已匹配', UNMATCHED: '未匹配', CHANNEL_MISMATCH: '连接不一致', ALREADY_RECONCILING: '已有对账记录', APPLIED: '已应用',
};
const reviewLabels: Record<string, string> = {
  AWAITING_INVOICE: '待收供应商账单', PENDING_FINANCE_CONFIRMATION: '待会计核对', CONFIRMED: '已确认', REJECTED: '已驳回',
};
const statusColor: Record<string, string> = {
  MATCHED: 'blue', PARTIALLY_MATCHED: 'gold', APPLIED: 'green', UNMATCHED: 'gold', CHANNEL_MISMATCH: 'volcano',
  ALREADY_RECONCILING: 'default', PENDING_FINANCE_CONFIRMATION: 'blue', CONFIRMED: 'green', REJECTED: 'red',
};

function statusTag(value: string, labels: Record<string, string>) {
  return <Tag color={statusColor[value]}>{labels[value] ?? value}</Tag>;
}

function money(value: string | number | null | undefined, currency?: string) {
  return value == null ? '—' : `${currency ?? ''} ${Number(value).toFixed(2)}`.trim();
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
        <Table rowKey="id" size="small" scroll={{ x: 850 }} pagination={{ pageSize: 25, showSizeChanger: true }}
          dataSource={detail.lines.filter((item: any) => filter === 'ALL' || (filter === 'MATCHED') === ['MATCHED', 'APPLIED'].includes(item.matchStatus))}
          columns={[
            { title: 'Excel 行', dataIndex: 'lineNo' }, { title: '承运商运单号', dataIndex: 'trackingNumber' },
            { title: '系统订单', render: (_, item: any) => item.order?.orderNo ?? '—' },
            { title: '实重', dataIndex: 'supplierActualWeightKg', render: weight },
            { title: '收费重', dataIndex: 'finalChargeableWeightKg', render: weight },
            { title: '供应商成本', render: (_, item: any) => <>{money(item.supplierFinalCost, item.currency ?? detail.currency)}{item.rawData?.source === 'fedex-xlsx' && item.supplierFinalCost != null && <div>未税</div>}</> },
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
  const [detail, setDetail] = useState<any>(null);
  const [opening, setOpening] = useState('');
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState<'recalculate' | 'confirm' | null>(null);
  const [status, setStatus] = useState('ALL');
  const [search, setSearch] = useState('');
  const [confirmForm] = Form.useForm();
  const [notice, noticeHolder] = message.useMessage();
  const finalReceivable = Form.useWatch('finalReceivableAmount', confirmForm);
  const order = detail?.order;
  const reconciliation = detail?.reconciliation;
  const source = reconciliation?.sourceLine;
  const raw = source?.rawData;
  const fedex = raw?.source === 'fedex-xlsx';
  const quote = detail?.quote;
  const pending = reconciliation?.status === 'PENDING_FINANCE_CONFIRMATION';
  const confirmationDifference = /^\d+(\.\d{1,2})?$/.test(finalReceivable ?? '')
    ? (Math.round(Number(finalReceivable) * 100) - Math.round(Number(order?.prechargedAmount ?? 0) * 100)) / 100 : null;

  const load = async (id: string) => setDetail(await (await request(`/admin/v1/billing/reconciliation-orders/${id}`)).json());
  const open = async (id: string) => {
    setOpening(id);
    try { await load(id); } catch (error) { notice.error(errorText(error)); } finally { setOpening(''); }
  };
  const submit = async (value: any) => {
    if (!action || !reconciliation) return;
    setBusy(true);
    try {
      await request(`${reconciliationPath}/${reconciliation.id}/${action}`, { method: 'POST', body: JSON.stringify(value) });
      notice.success(action === 'recalculate' ? '已保存重算结果' : '会计已确认最终应收');
      setAction(null);
      await load(order.id);
      await refresh();
    } catch (error) { notice.error(errorText(error)); } finally { setBusy(false); }
  };

  const rows = (data.reconciliations ?? []).filter((item: any) => {
    const query = search.trim().toLowerCase();
    const hasDifference = Number(item.costDifference ?? 0) !== 0 || Number(weightDifference(item.finalChargeableWeightKg, item.estimatedChargeableKg)) !== 0;
    return (status === 'ALL' || status === item.status || (status === 'DIFFERENCE' && hasDifference))
      && (!query || [item.carrierTrackingNumber, item.orderNo, item.customer?.username].some((value) => String(value ?? '').toLowerCase().includes(query)));
  });
  const declaredActual = order?.boxes?.length ? order.boxes.reduce((sum: number, box: any) => sum + Number(box.weightKg), 0) : null;
  const comparisons = order ? [
    { key: 'actual', metric: '实重', system: weight(declaredActual), supplier: weight(order.supplierActualWeightKg), delta: difference(weightDifference(order.supplierActualWeightKg, declaredActual), weight) },
    { key: 'chargeable', metric: '收费重', system: weight(order.estimatedChargeableKg), supplier: weight(order.finalChargeableWeightKg), delta: difference(weightDifference(order.finalChargeableWeightKg, order.estimatedChargeableKg), weight) },
    {
      key: 'cost', metric: '未税成本', system: money(detail.cost.system, detail.cost.systemCurrency),
      supplier: money(detail.cost.supplier, source?.currency),
      delta: difference(detail.cost.difference, (value) => money(value, source?.currency)),
    },
  ] : [];

  return <section className="workspace-panel">
    {noticeHolder}
    <Typography.Title level={2}>订单对账</Typography.Title>
    <Space wrap className="billing-filter">
      <Input.Search allowClear placeholder="搜索运单号、订单号或客户" value={search} onChange={(event) => setSearch(event.target.value)} />
      <Select value={status} onChange={setStatus} options={[
        { value: 'ALL', label: '全部订单' }, { value: 'AWAITING_INVOICE', label: '待收供应商账单' },
        { value: 'PENDING_FINANCE_CONFIRMATION', label: '待会计核对' }, { value: 'DIFFERENCE', label: '有差异' },
        { value: 'CONFIRMED', label: '已确认' },
      ]} />
    </Space>
    <Table rowKey="id" dataSource={rows} scroll={{ x: 840 }} pagination={{ pageSize: 15 }} columns={[
      { title: '承运商运单号 / 订单号', render: (_, item: any) => <><strong>{item.carrierTrackingNumber ?? item.orderNo}</strong>{item.carrierTrackingNumber && <div>{item.orderNo}</div>}</> },
      { title: '客户', render: (_, item: any) => item.customer?.username },
      { title: '服务', render: (_, item: any) => item.service?.name },
      { title: '收费重差', render: (_, item: any) => difference(weightDifference(item.finalChargeableWeightKg, item.estimatedChargeableKg), weight) },
      { title: '未税成本差', render: (_, item: any) => difference(item.costDifference, (value) => money(value, item.currency)) },
      { title: '状态', dataIndex: 'status', render: (value) => statusTag(value, reviewLabels) },
      { title: '操作', render: (_, item: any) => <Button size="small" loading={opening === item.id} onClick={() => void open(item.id)}>查看对账</Button> },
    ]} />
    <Drawer width="min(900px, 100vw)" open={Boolean(detail)} title={order?.carrierTrackingNumber ?? order?.orderNo ?? '对账详情'} onClose={() => setDetail(null)}
      extra={pending && <Space>
        <Button onClick={() => setAction('recalculate')}>重算费用</Button>
        <Button type="primary" onClick={() => { confirmForm.resetFields(); confirmForm.setFieldValue('finalReceivableAmount', quote?.total); setAction('confirm'); }}>会计确认</Button>
      </Space>}>
      {order && <>
        <Descriptions size="small" column={{ xs: 1, sm: 2, md: 3 }} items={[
          { key: 'order', label: '系统订单', children: order.orderNo },
          { key: 'customer', label: '客户', children: order.customer?.username },
          { key: 'status', label: '状态', children: statusTag(reconciliation?.status ?? 'AWAITING_INVOICE', reviewLabels) },
          ...(source ? [{ key: 'source', label: '账单来源', span: 3, children: <>{source.batch.originalFilename} · 第 {source.lineNo} 行{raw?.invoiceNumber && <> · 发票 {raw.invoiceNumber}</>}</> }] : []),
        ]} />
        {!reconciliation && <Alert type="info" showIcon message="该提单正在等待供应商账单" />}
        <Divider orientation="left">重量与成本</Divider>
        <Table rowKey="key" size="small" pagination={false} scroll={{ x: 480 }} dataSource={comparisons} columns={[
          { title: '核对项', dataIndex: 'metric' }, { title: '系统', dataIndex: 'system', align: 'right' },
          { title: source?.batch.supplier.name ?? '供应商', dataIndex: 'supplier', align: 'right' }, { title: '供应商 − 系统', dataIndex: 'delta', align: 'right' },
        ]} />
        <Typography.Paragraph className="billing-note" type="secondary">系统重量取下单录入实重和预估收费重。系统未税成本取按账单收费重重算的成本表合计{quote?.costVersion ? `（${quote.costVersion}）` : ''}。</Typography.Paragraph>
        {detail.quoteError && <Alert type="warning" showIcon message={detail.quoteError} />}
        {source && !fedex && <Typography.Paragraph>手工录入供应商成本 {money(source.supplierFinalCost, source.currency ?? source.batch.currency)}</Typography.Paragraph>}
        {fedex && <Collapse items={[
          { key: 'charges', label: `FedEx 费用 · 税额 ${money(raw.taxAmount, source.currency)} · 含税 ${money(raw.grossAmount, source.currency)}`, children:
            <Table rowKey={(_, index) => String(index)} size="small" pagination={false} dataSource={raw.fees ?? []} columns={[
              { title: '账单费用项', dataIndex: 'label' }, { title: '金额', dataIndex: 'amount', align: 'right', render: (value) => money(value, source.currency) },
            ]} /> },
          ...(raw.packages?.length ? [{ key: 'packages', label: `FedEx 包裹 · ${raw.packages.length} 件`, children:
            <Table rowKey="lineNo" size="small" dataSource={raw.packages} pagination={false} scroll={{ x: 480 }} columns={[
              { title: 'Excel 行', dataIndex: 'lineNo' }, { title: '包裹运单号', dataIndex: 'trackingNumber' },
              { title: '实重', dataIndex: 'actualWeightKg', render: weight }, { title: '收费重', dataIndex: 'chargeableWeightKg', render: weight },
            ]} /> }] : []),
        ]} />}
        <Divider orientation="left">客户结算</Divider>
        <Descriptions size="small" column={{ xs: 1, sm: 2, md: 3 }} items={[
          { key: 'precharged', label: '已预扣', children: money(order.prechargedAmount, order.currency) },
          { key: 'recalculated', label: '重算应收', children: money(quote?.total, order.currency) },
          { key: 'final', label: '已确认应收', children: money(reconciliation?.finalAmount, order.currency) },
          ...(reconciliation?.differenceAmount == null ? [] : [{ key: 'delta', label: '结算差额', children: money(reconciliation.differenceAmount, order.currency) }]),
        ]} />
      </>}
    </Drawer>
    <Modal open={action === 'recalculate'} destroyOnClose title="按账单收费重重算" zIndex={1200} footer={null} onCancel={() => { if (!busy) setAction(null); }}>
      {order && <Form key={order.id} layout="vertical" initialValues={{
        asOfDate: String(reconciliation?.recalculations?.[0]?.asOfDate ?? order.createdAt).slice(0, 10),
        boxes: order.boxes.map((box: any) => ({ boxId: box.id, finalChargeableWeightKg: box.finalChargeableWeightKg })),
      }} onFinish={submit}>
        <Form.Item name="asOfDate" label="计费日期" rules={[{ required: true }]}><Input type="date" /></Form.Item>
        {order.service.measurementMethod === 'PER_BOX' ? <Form.List name="boxes">{(fields) => fields.map((field) => <div key={field.key}>
          <Form.Item name={[field.name, 'boxId']} hidden><Input /></Form.Item>
          <Form.Item name={[field.name, 'finalChargeableWeightKg']} label={`${order.boxes[field.name]?.boxNo} · 最终收费重 kg`} rules={[{ required: true }, { pattern: /^\d+(\.\d{1,3})?$/, message: '请输入最多三位小数的重量' }]}><Input inputMode="decimal" /></Form.Item>
        </div>)}</Form.List> : <Typography.Paragraph>整票收费重 {weight(order.finalChargeableWeightKg)}</Typography.Paragraph>}
        <Button type="primary" htmlType="submit" loading={busy}>保存重算结果</Button>
      </Form>}
    </Modal>
    <Modal open={action === 'confirm'} forceRender title="确认最终应收" zIndex={1200} footer={null} onCancel={() => { if (!busy) setAction(null); }}>
      <Form form={confirmForm} layout="vertical" onFinish={submit}>
        <Typography.Paragraph>已预扣 {money(order?.prechargedAmount, order?.currency)}</Typography.Paragraph>
        <Form.Item name="finalReceivableAmount" label="最终应收金额" rules={[{ required: true }, { pattern: /^\d+(\.\d{1,2})?$/, message: '请输入最多两位小数的金额' }]}><Input inputMode="decimal" /></Form.Item>
        {confirmationDifference != null && <Typography.Paragraph>
          {confirmationDifference === 0 ? '余额无需调整' : `确认后${confirmationDifference > 0 ? '补扣' : '退款'} ${money(Math.abs(confirmationDifference), order?.currency)}`}
        </Typography.Paragraph>}
        <Form.Item name="confirmationNote" label="确认备注"><Input.TextArea rows={3} /></Form.Item>
        <Button type="primary" htmlType="submit" loading={busy}>确认并调整余额</Button>
      </Form>
    </Modal>
  </section>;
}
