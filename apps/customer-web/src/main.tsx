import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { useLiveOrders, useLiveOrderDetail, useStableOrders, type LiveOrders } from '@movix/order-live';
import { createRoot } from 'react-dom/client';
import { BellOutlined, DeleteOutlined, FileExcelOutlined, FileTextOutlined, LogoutOutlined, PlusOutlined, WalletOutlined } from '@ant-design/icons';
import { Alert, AutoComplete, Badge, Button, Card, Col, ConfigProvider, Descriptions, Divider, Empty, Form, Input, InputNumber, Layout, List, Modal, Row, Select, Space, Spin, Statistic, Table, Tag, Typography, message, type ThemeConfig } from 'antd';
import 'antd/dist/reset.css';
import './styles.css';
import { CustomerOrderImport } from './customer-order-import';
import { CustomerRecharges } from './customer-recharges';
import { useAppVersion } from './use-app-version';
import { errorText, showDispatchError, showDispatchFailures, showOperationError } from './error-dialog';
import { buildLabelArchive, type BatchLabelFailure } from './customer-order-batch';

const customerTheme: ThemeConfig = {
  token: {
    colorPrimary: '#25535e',
    colorInfo: '#25535e',
    colorSuccess: '#087859',
    colorWarning: '#b95a09',
    colorError: '#c53740',
    colorText: '#192f37',
    colorTextSecondary: '#415b62',
    colorTextDescription: '#526c72',
    colorTextPlaceholder: '#526c72',
    colorBorder: '#a3b8bb',
    colorBorderSecondary: '#d5e0e0',
    colorBgBase: '#f5f8f7',
    colorBgLayout: '#e0e9e9',
    colorBgContainer: '#f5f8f7',
    colorBgElevated: '#f5f8f7',
    colorBgMask: 'rgba(21, 43, 51, 0.40)',
    fontFamily: '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
    borderRadius: 7,
    controlHeight: 36,
  },
  components: {
    Button: { primaryShadow: 'none', defaultShadow: 'none', fontWeight: 500 },
    Card: { headerHeight: 48, headerBg: '#edf3f2', headerFontSize: 16, bodyPadding: 20 },
    Form: { labelColor: '#415b62' },
    Table: {
      headerBg: '#cfddde', headerColor: '#2a4b53', headerSplitColor: 'transparent',
      rowHoverBg: '#e5eeee', rowSelectedBg: '#deebeb', rowSelectedHoverBg: '#d5e6e6',
      cellPaddingBlock: 12, cellPaddingInline: 14, cellPaddingBlockSM: 9, cellPaddingInlineSM: 12,
    },
  },
};

const API = import.meta.env.VITE_API_BASE ?? '/api';
const assistNonce = new URLSearchParams(window.location.search).get('admin_assist');
const assistMode = Boolean(assistNonce);
const ASSIST_TOKEN_KEY = 'movix.customer.assist.token';
const ASSIST_ADMIN_KEY = 'movix.customer.assist.admin';

const shipmentStatusLabels: Record<string, string> = { SUBMITTED: '已下单', GENERATING: '面单生成中', GENERATED: '已生成面单', RECEIVED: '已收货', RETURNED: '已退件', CANCELLED: '已取消', FAILED: '下单失败', UNKNOWN: '面单生成结果未知' };
const feeStatusLabels: Record<string, string> = { PRECHARGED: '已预扣（待最终确认）', FINAL_WEIGHT_PENDING: '最终收费重待确认', RECONCILIATION_PENDING: '待会计核对', RECONCILED: '已出账', REFUNDED: '已退款', ADJUSTED: '已调整' };
const walletLedgerLabels: Record<string, string> = {
  OPENING_BALANCE: '期初余额',
  ADMIN_CREDIT: '管理员充值',
  ADMIN_DEBIT: '管理员扣款',
  SHIPPING_PRECHARGE: '运单预扣',
  CANCELLATION_REFUND: '取消订单退款',
  RECONCILIATION_DEBIT: '对账补扣',
  RECONCILIATION_REFUND: '对账退款',
  REVERSAL: '冲正',
};
const dispatchStatusLabels: Record<string, string> = { PENDING: '等待面单生成', VALIDATING: '正在校验', CREATING: '正在生成面单', READY: '面单已生成', FAILED: '下单失败', UNKNOWN: '未知错误', PAUSED: '已暂停（待核查）', STALLED: '生成异常待核查', BLOCKED: '暂不支持自动打单', CANCELLED: '订单已取消' };
const trackingStatusLabels: Record<string, string> = { PENDING: '等待面单', LABEL_CREATED: '待承运商揽收', IN_TRANSIT: '运输中', OUT_FOR_DELIVERY: '派送中', DELIVERED: '已妥投', EXCEPTION: '运输异常', RETURNING: '退回中', RETURNED: '已退回', UNKNOWN: '状态待确认', CANCELLED: '已取消' };
function trackingStatusLabel(value: unknown) { return trackingStatusLabels[String(value ?? '')] ?? '待更新'; }
function shipmentStatusLabel(value: unknown) { const code = String(value ?? ''); return shipmentStatusLabels[code] ?? (code || '—'); }
function feeStatusLabel(value: unknown) { const code = String(value ?? ''); return feeStatusLabels[code] ?? (code || '—'); }
function dispatchStatusLabel(value: unknown) { const code = String(value ?? ''); return dispatchStatusLabels[code] ?? (code || '—'); }
function labelPdfFilename(label: any) { return `label-${String(label.trackingNumber ?? label.id ?? 'label').replace(/[^A-Za-z0-9._-]/g, '_')}.pdf`; }
function downloadFile(blob: Blob, filename: string) { const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; document.body.appendChild(anchor); anchor.click(); anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 60_000); }
function downloadPdf(blob: Blob, filename: string) { downloadFile(new Blob([blob], { type: 'application/pdf' }), filename); }

function CustomerApp() {
  const [token, setToken] = useState(() => assistMode ? sessionStorage.getItem(ASSIST_TOKEN_KEY) ?? '' : localStorage.getItem('movix.customer.token') ?? '');
  const activeToken = useRef(token);
  const [initializing, setInitializing] = useState(Boolean(token));
  const [assistedBy, setAssistedBy] = useState(() => assistMode ? sessionStorage.getItem(ASSIST_ADMIN_KEY) ?? '' : '');
  const [assistEnded, setAssistEnded] = useState(false);
  const [bootstrapError, setBootstrapError] = useState('');
  const updateAvailable = useAppVersion();
  const [showUpdateDialog, setShowUpdateDialog] = useState(false);
  const [account, setAccount] = useState<any>(null);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [services, setServices] = useState<any[]>([]);
  const [countries, setCountries] = useState<any[]>([]);
  const [declarationFields, setDeclarationFields] = useState<any>(null);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const clearSession = useCallback((expired = false, expectedToken?: string) => {
    if (expectedToken && activeToken.current !== expectedToken) return;
    if (!activeToken.current) return;
    activeToken.current = '';
    if (assistMode) { sessionStorage.removeItem(ASSIST_TOKEN_KEY); sessionStorage.removeItem(ASSIST_ADMIN_KEY); setAssistEnded(true); }
    else localStorage.removeItem('movix.customer.token');
    setToken(''); setAccount(null); setNotifications([]); setSuppliers([]); setServices([]); setCountries([]); setDeclarationFields(null);
    setCreating(false); setImporting(false); setInitializing(false); setBootstrapError('');
    if (expired) message.warning('登录已过期，请重新登录');
  }, []);
  useEffect(() => {
    if (!assistMode || !assistNonce || token || assistEnded) return;
    const adminUrl = new URL('/', window.location.origin);
    if (import.meta.env.DEV) adminUrl.port = String(Number(window.location.port) - 1);
    const sendReady = () => window.opener?.postMessage({ type: 'MOVIX_CUSTOMER_ASSIST_READY', nonce: assistNonce }, adminUrl.origin);
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.opener || event.origin !== adminUrl.origin || event.data?.type !== 'MOVIX_CUSTOMER_ASSIST_SESSION' || event.data?.nonce !== assistNonce) return;
      const nextToken = event.data.accessToken;
      if (typeof nextToken !== 'string' || !nextToken) return;
      const adminName = String(event.data.assistedBy?.username ?? '管理员');
      sessionStorage.setItem(ASSIST_TOKEN_KEY, nextToken);
      sessionStorage.setItem(ASSIST_ADMIN_KEY, adminName);
      activeToken.current = nextToken;
      setAssistedBy(adminName);
      setInitializing(true);
      setToken(nextToken);
      window.opener?.postMessage({ type: 'MOVIX_CUSTOMER_ASSIST_ACK', nonce: assistNonce }, adminUrl.origin);
    };
    window.addEventListener('message', onMessage);
    sendReady();
    const timer = window.setInterval(sendReady, 500);
    return () => { window.clearInterval(timer); window.removeEventListener('message', onMessage); };
  }, [assistEnded, token]);
  const request = useCallback(async (path: string, options: RequestInit = {}) => {
    const response = await fetch(`${API}${path}`, { ...options, headers: { Authorization: `Bearer ${token}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
    if (!response.ok) {
      if (response.status === 401) clearSession(true, token);
      const body = await response.json().catch(() => ({}));
      const messageText = Array.isArray(body.message) ? body.message.join('；') : body.message || `请求失败（${response.status}）`;
      const detailText = Array.isArray(body.errors) ? body.errors.map((item: any) => `${item.code ? `[${item.code}] ` : ''}${item.message ?? String(item)}`).join('；') : body.errors?.message ?? '';
      const error = new Error(detailText && !String(messageText).includes(detailText) ? `${messageText}：${detailText}` : messageText) as Error & { status?: number };
      error.status = response.status;
      throw error;
    }
    return response;
  }, [clearSession, token]);
  const orderLive = useLiveOrders(request, '/customer/v1/orders', Boolean(token && account), showDispatchFailures);
  const refresh = useCallback(async () => {
    if (!token) return;
    try {
      const [nextAccount, nextNotifications, nextDeclarationFields, nextCountries] = await Promise.all([request('/customer/v1/account').then((response) => response.json()), request('/customer/v1/notifications').then((response) => response.json()), request('/customer/v1/declaration-fields').then((response) => response.json()), request('/customer/v1/countries').then((response) => response.json())]);
      if (activeToken.current !== token) return;
      setAccount(nextAccount); setNotifications(nextNotifications); setDeclarationFields(nextDeclarationFields); setCountries(nextCountries);
      await orderLive.refresh();
      if (nextAccount.status !== 'FROZEN') { const [nextSuppliers, nextServices] = await Promise.all([request('/customer/v1/orders/orderable-suppliers').then((response) => response.json()), request('/customer/v1/services').then((response) => response.json())]); if (activeToken.current !== token) return; setSuppliers(nextSuppliers); setServices(nextServices); } else { setSuppliers([]); setServices([]); }
      setBootstrapError('');
    } catch (error) {
      if ((error as { status?: number }).status !== 401) { setBootstrapError(errorText(error)); showOperationError(error, '客户中心加载失败'); }
    } finally { if (activeToken.current === token) { setInitializing(false); } }
  }, [request, token, orderLive.refresh]);
  useEffect(() => { void refresh(); }, [refresh]);
  const lastResumeCheck = useRef(Date.now());
  useEffect(() => {
    if (!token) return;
    const revalidate = (force = false) => {
      if (document.hidden || (!force && Date.now() - lastResumeCheck.current < 60_000)) return;
      lastResumeCheck.current = Date.now();
      void request('/customer/v1/account').then((response) => response.json()).then((nextAccount) => {
        if (activeToken.current === token) setAccount(nextAccount);
      }).catch((error) => { if ((error as { status?: number }).status !== 401) message.warning('会话检查暂时失败，请检查网络后重试'); });
    };
    const onVisible = () => revalidate();
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) revalidate(true); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onPageShow);
    return () => { document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('pageshow', onPageShow); };
  }, [request, token]);
  const completeLogin = (value: string) => {
    if (!value) { showOperationError('登录响应缺少访问令牌', '登录失败'); return; }
    activeToken.current = value;
    localStorage.setItem('movix.customer.token', value);
    setBootstrapError(''); setInitializing(true);
    setToken(value);
  };
  const logout = () => { clearSession(); if (assistMode) window.close(); };
  const versionNotice = updateAvailable && <><Alert banner showIcon type="warning" message="系统已发布新版本；刷新前请先保存正在填写的内容。" action={<Button size="small" onClick={() => setShowUpdateDialog(true)}>刷新页面</Button>} /><Modal open={showUpdateDialog} title="刷新到新版本？" okText="刷新页面" onOk={() => window.location.reload()} onCancel={() => setShowUpdateDialog(false)}>刷新将清空尚未提交的运单表单和导入预览。</Modal></>;
  if (!token) return assistMode ? <main className="customer-login"><Card title={assistEnded ? '协助会话已结束' : '正在连接客户协助会话'} style={{ width: 420 }}><Typography.Paragraph>{assistEnded ? '请返回管理员端重新打开客户首页。' : '请保持管理员端和此标签页打开；连接失败时返回管理员端重试。'}</Typography.Paragraph><Button onClick={() => window.close()}>关闭标签页</Button></Card></main> : <>{versionNotice}<Login onSuccess={completeLogin} /></>;
  if (initializing) return <>{versionNotice}<main className="customer-login"><Spin size="large" tip="正在验证登录状态"><div style={{ width: 280, height: 120 }} /></Spin></main></>;
  if (!account) return <>{versionNotice}<main className="customer-login"><Card title="暂时无法加载客户中心" style={{ width: 380 }}><Typography.Paragraph>{bootstrapError || '请检查网络连接后重试。'}</Typography.Paragraph><Space><Button type="primary" onClick={() => void refresh()}>重试</Button><Button onClick={logout}>重新登录</Button></Space></Card></main></>;
  const openOrderDialog = async (kind: 'create' | 'import') => {
    try {
      const latest = await (await request('/customer/v1/declaration-fields')).json();
      setDeclarationFields(latest);
      if (kind === 'create') setCreating(true);
      else setImporting(true);
    } catch (error) { showOperationError(error, '申报必填配置加载失败'); }
  };
  return <>
    {versionNotice}
    {assistMode && <Alert banner showIcon type="warning" message={`管理员 ${assistedBy || "正在协助"} 正在操作客户 ${account.username} 的账户`} description="协助会话有效期为 15 分钟；此标签页中的操作会使用该客户账户，结束后请点击右上角的结束协助。" />}
    <Layout className="customer-layout">
      <header className="customer-header">
        <div className="customer-header__inner">
          <b className="customer-brand"><i aria-hidden="true">M</i> MOVIX FREIGHT</b>
          <div className="customer-header__account">
            <Badge count={notifications.filter((item) => !item.readAt).length} size="small">
              <span className="customer-header__notice"><BellOutlined /> 消息</span>
            </Badge>
            <span className="customer-header__username">{account?.username ?? '客户自助中心'}</span>
          </div>
          <nav className="customer-header__actions" aria-label="客户中心操作">
            {account?.status !== 'FROZEN' && <Button icon={<FileExcelOutlined />} onClick={() => { void openOrderDialog('import'); }}>Excel 批量导入</Button>}
            {account?.status !== 'FROZEN' && <Button type="primary" onClick={() => { void openOrderDialog('create'); }}>创建运单</Button>}
            <Button type="text" icon={<LogoutOutlined />} onClick={logout}>{assistMode ? "结束协助" : "退出"}</Button>
          </nav>
        </div>
      </header>
      <main className="customer-main">
        <Portal account={account} notifications={notifications} orderLive={orderLive} request={request} refresh={refresh} />
      </main>
      <Modal open={creating} footer={null} width={1060} destroyOnClose onCancel={() => setCreating(false)} title="创建运单">
        <CustomerOrderCreate suppliers={suppliers} countries={countries} declarationFields={declarationFields} request={request} onDone={async () => { setCreating(false); await refresh(); }} />
      </Modal>
      <Modal open={importing} footer={null} width={1060} destroyOnClose onCancel={() => setImporting(false)} title="Excel 批量导入运单">
        <CustomerOrderImport services={services} request={request} onDone={refresh} />
      </Modal>
    </Layout>
  </>;
}

function Login({ onSuccess }: { onSuccess: (token: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [errorDialogOpen, setErrorDialogOpen] = useState(false);
  const submit = async (value: { username: string; password: string }) => {
    setBusy(true);
    setLoginError('');
    setErrorDialogOpen(false);
    try {
      const response = await fetch(`${API}/auth/customer/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
      const body = await response.json().catch(() => ({})) as { message?: string | string[]; accessToken?: string };
      if (!response.ok) throw new Error(response.status === 401 ? '用户名或密码错误，请检查后重试。' : (Array.isArray(body.message) ? body.message.join('；') : body.message) || `登录失败（${response.status}）`);
      if (!body.accessToken) throw new Error('登录响应缺少访问令牌，请稍后重试。');
      onSuccess(body.accessToken);
    } catch (error) {
      setLoginError(error instanceof TypeError ? '网络连接失败，请检查网络后重试。' : errorText(error));
      setErrorDialogOpen(true);
    } finally { setBusy(false); }
  };
  return <main className="customer-login"><section className="customer-login__panel"><div className="customer-login__mark">M</div><span className="customer-login__eyebrow">MOVIX FREIGHT / CUSTOMER DESK</span><Typography.Title>登录客户中心</Typography.Title><Typography.Paragraph>查看账户余额、订单面单与重要提醒。</Typography.Paragraph><Form layout="vertical" onFinish={submit}><Form.Item name="username" label="用户名" rules={[{ required: true }]}><Input autoFocus /></Form.Item><Form.Item name="password" label="密码" rules={[{ required: true }]}><Input.Password /></Form.Item><Button block type="primary" htmlType="submit" loading={busy}>登录</Button></Form>{loginError && <Alert type="error" showIcon message={loginError} style={{ marginTop: 16 }} />}</section><Modal title="登录失败" open={errorDialogOpen} okText="我知道了" onOk={() => setErrorDialogOpen(false)} onCancel={() => setErrorDialogOpen(false)} cancelButtonProps={{ style: { display: 'none' } }}><Typography.Text>{loginError}</Typography.Text></Modal></main>;
}

function CustomerOrderCreate({ suppliers, countries, declarationFields, request, onDone }: { suppliers: any[]; countries: any[]; declarationFields: any; request: (path: string, options?: RequestInit) => Promise<Response>; onDone: () => Promise<void> }) {
  const [form] = Form.useForm(); const [quote, setQuote] = useState<any>(null); const [route, setRoute] = useState<any>(null); const supplierId = Form.useWatch('supplierId', form); const country = Form.useWatch('recipientCountryCode', form); const boxes = Form.useWatch('boxes', form) ?? [];
  const [submissionError, setSubmissionError] = useState('');
  const [pendingOrder, setPendingOrder] = useState<{ body: ReturnType<typeof orderBody>; preview: any } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [createdOrder, setCreatedOrder] = useState<{ orderNo: string; estimatedChargeableKg: string } | null>(null);
  const service = route?.service;
  const countryOptions = countries.filter((item) => item.enabled).map((item) => ({ value: item.chineseName, label: `${item.chineseName} · ${item.code}` }));
  const configuredRequired = new Set((declarationFields?.fields ?? []).filter((field: any) => field.required).map((field: any) => field.code));
  const driverRequired = route?.route?.fieldSchema?.declarationRequired ?? [];
  const isPanEurope = route?.route?.routeType === 'PAN_EUROPE';
  const declarationRules = (code: string, label: string) => configuredRequired.has(code) || driverRequired.includes(code) ? [{ required: true, message: `请填写${label}` }] : [];
  useEffect(() => { if (!supplierId || !country) { setRoute(null); return; } let cancelled = false; void (async () => { try { const result = await (await request(`/customer/v1/orders/route?supplierId=${encodeURIComponent(supplierId)}&country=${encodeURIComponent(country)}`)).json(); if (!cancelled) { setRoute(result); setQuote(null); } } catch (error) { if (!cancelled) { setRoute(null); setQuote(null); message.warning(errorText(error)); } } })(); return () => { cancelled = true; }; }, [supplierId, country, request]);
  const orderBody = (value: any) => ({ supplierId: value.supplierId, clientReference: value.clientReference?.trim(), idempotencyKey: crypto.randomUUID(), recipientName: value.recipientName, recipientCompany: value.recipientCompany || undefined, recipientPhone: value.recipientPhone, recipientCountryCode: value.recipientCountryCode, recipientPostcode: value.recipientPostcode, recipientCity: value.recipientCity, recipientState: value.recipientState || undefined, recipientAddress: value.recipientAddress, recipientResidential: Boolean(value.recipientResidential), estimatedChargeableKg: String(value.estimatedChargeableKg), taxWith: value.taxWith, taxNumber: value.taxNumber, deliveryWith: value.deliveryWith, exportWith: value.exportWith, importWith: value.importWith, shipmentAttrs: value.shipmentAttrs, boxes: value.boxes.map((box: any) => ({ boxNo: box.boxNo || undefined, weightKg: String(box.weightKg), lengthCm: String(box.lengthCm), widthCm: String(box.widthCm), heightCm: String(box.heightCm), items: box.items.map((item: any) => ({ ...item, quantity: item.quantity === undefined || item.quantity === null || item.quantity === '' ? undefined : Number(item.quantity), unitDeclaredValue: item.unitDeclaredValue === undefined || item.unitDeclaredValue === null || item.unitDeclaredValue === '' ? undefined : String(item.unitDeclaredValue) })) })) });
  const quoteOrder = async () => { try { const value = await form.validateFields(); if (!route) throw new Error('该供应商尚未配置此目的国的国家路由'); const response = await request('/customer/v1/orders/quote', { method: 'POST', body: JSON.stringify(orderBody(value)) }); setQuote(await response.json()); } catch (error) { showOperationError(error, '订单试算失败'); } };
  const showSubmitError = (error: unknown) => {
    const fields = (error as { errorFields?: Array<{ name?: Array<string | number>; errors?: string[] }> } | null)?.errorFields;
    if (Array.isArray(fields) && fields.length) {
      const labels: Record<string, string> = { supplierId: '服务', estimatedChargeableKg: '预估收费重', recipientName: '收件人', recipientAddress: '收件地址', recipientPhone: '电话', recipientCountryCode: '目的国家', recipientPostcode: '邮编', recipientCity: '城市', weightKg: '实重', lengthCm: '长度', widthCm: '宽度', heightCm: '高度', chineseName: '中文品名', englishName: '英文品名', harmonizedCode: 'HS 编码', quantity: '数量', unitDeclaredValue: '单件货值', declaredValueCurrency: '申报币种' };
      const details = fields.map((field) => {
        const path = field.name ?? [];
        const code = String(path.at(-1) ?? '表单字段');
        const prefix = path[0] === 'boxes' ? `第 ${Number(path[1]) + 1} 箱${path[2] === 'items' ? `第 ${Number(path[3]) + 1} 条申报明细` : ''}` : '';
        const reason = field.errors?.find((item) => !/is required$/.test(item)) ?? '请填写';
        return `${prefix}${labels[code] ?? code}：${reason}`;
      });
      setSubmissionError(details.slice(0, 12).join('\n') + (details.length > 12 ? `\n另有 ${details.length - 12} 项，请检查表单标红字段。` : ''));
      return;
    }
    setSubmissionError(errorText(error).replace(/boxes\.(\d+)\.weightKg must match [^；\n]+/g, (_match, index: string) => `第 ${Number(index) + 1} 箱的实重格式不正确：请输入大于 0 的数字，最多保留 3 位小数（如 1.250）`));
  };
  const submit = async (value: any) => {
    setSubmissionError('');
    try {
      if (!route) throw new Error('请先选择已配置目的国路由的供应商');
      const body = orderBody(value);
      const preview = await (await request('/customer/v1/orders/quote', { method: 'POST', body: JSON.stringify(body) })).json();
      setQuote(preview);
      setPendingOrder({ body, preview });
    } catch (error) { showSubmitError(error); }
  };
  const confirmOrder = async () => {
    if (!pendingOrder || submitting) return;
    setSubmitting(true);
    setSubmissionError('');
    try {
      const response = await request('/customer/v1/orders', { method: 'POST', body: JSON.stringify(pendingOrder.body) });
      const order = await response.json();
      if (!order.orderNo) throw new Error('创建订单响应缺少订单号，请先到订单列表核对结果，避免重复下单');
      setPendingOrder(null);
      setCreatedOrder({ orderNo: order.orderNo, estimatedChargeableKg: String(order.estimatedChargeableKg ?? pendingOrder.body.estimatedChargeableKg) });
    } catch (error) { showSubmitError(error); }
    finally { setSubmitting(false); }
  };
  return <Form form={form} layout="vertical" initialValues={{ recipientCity: '', recipientPostcode: '', recipientAddress: '', recipientPhone: '', recipientResidential: false, estimatedChargeableKg: '1.000', boxes: [{ weightKg: '1.000', lengthCm: '20', widthCm: '15', heightCm: '10', items: [{ chineseName: '', englishName: '', itemWeightKg: '', originCountryCode: '', harmonizedCode: '', quantity: 1, unitDeclaredValue: '1.00', declaredValueCurrency: 'EUR' }] }] }} onValuesChange={() => setQuote(null)} onFinish={submit} onFinishFailed={showSubmitError}>
    <Alert className="customer-create__notice" type="info" showIcon message="提交订单后将按试算结果从对应 EUR 或 GBP 钱包预扣，并自动进入面单校验与生成队列。" />
    <Card size="small" title="收件人和服务"><Form.Item name="clientReference" label="客户参考号" rules={[{ required: true, whitespace: true, message: '请填写客户参考号' }, { max: 100, message: '最多 100 个字符' }]}><Input maxLength={100} placeholder="客户自己的订单号" /></Form.Item><Row gutter={12}><Col span={12}><Form.Item name="supplierId" label="服务" rules={[{ required: true }]}><Select showSearch optionFilterProp="label" options={suppliers.map((item) => ({ value: item.id, label: `${item.carrier?.name ?? ''} · ${item.name}` }))} /></Form.Item></Col><Col span={12}><Form.Item name="estimatedChargeableKg" label="预估收费重 kg" rules={[{ required: true }]}><Input /></Form.Item></Col></Row><Row gutter={12}><Col span={6}><Form.Item name="recipientName" label="收件人" rules={[{ required: true }]}><Input /></Form.Item></Col><Col span={12}><Form.Item name="recipientAddress" label="地址" extra={`最多三段，每段 ${route?.route?.fieldSchema?.addressLineLimit ?? 20} 个字符，不拆分单词`} rules={[{ required: true }]}><Input /></Form.Item></Col><Col span={6}><Form.Item name="recipientPhone" label="电话" rules={[{ required: true }]}><Input /></Form.Item></Col></Row><Row gutter={12}><Col span={5}><Form.Item name="recipientCompany" label="公司"><Input /></Form.Item></Col><Col span={4}><Form.Item name="recipientCountryCode" label="国家" rules={[{ required: true }]}><AutoComplete options={countryOptions}><Input placeholder="例如 荷兰 或 NL" /></AutoComplete></Form.Item></Col><Col span={4}><Form.Item name="recipientPostcode" label="邮编" rules={[{ required: true }]}><Input /></Form.Item></Col><Col span={4}><Form.Item name="recipientCity" label="城市" rules={[{ required: true }]}><Input /></Form.Item></Col><Col span={4}><Form.Item name="recipientState" label="省/州" rules={route?.supplier?.carrier?.code === 'UPS' && route?.destinationCountryCode === 'IE' ? [{ required: true, max: 5, message: 'UPS 爱尔兰需填写省/州代码（最多 5 字符）' }] : []}><Input /></Form.Item></Col><Col span={3}><Form.Item name="recipientResidential" label="住宅地址"><Select options={[{ value: false, label: '否' }, { value: true, label: '是' }]} /></Form.Item></Col></Row>{route?.route?.fieldSchema?.shipmentOptions?.length > 0 && <Row gutter={12}>{route.route.fieldSchema.shipmentOptions.map((field: any) => <Col span={field.code === 'shipmentAttrs' ? 12 : 6} key={field.code}><Form.Item name={field.code} label={field.label}><Select mode={field.type === 'MULTI_SELECT' ? 'multiple' : undefined} options={field.options} /></Form.Item></Col>)}</Row>}</Card>
    {route && <Alert className="customer-create__notice" type="success" showIcon message="目的国已匹配，可继续填写订单" description={isPanEurope ? '请补充下方泛欧跨境申报信息后再提交。' : '当前目的国无需补充泛欧跨境申报信息。'} />}
    {route?.supplier?.carrier?.code === 'UPS' && <Alert type="info" showIcon message="UPS 普通包裹运输" description="每箱最多 70 kg，每箱英文品名合计最多 35 个可打印英文字符；不接受特殊清关区域、DDP/DDU、税号及危险品；爱尔兰请填写省/州代码。" />}
    {isPanEurope && <Alert className="customer-create__notice" type="warning" showIcon message="泛欧跨境申报信息" description="英文品名、HS 编码、数量、单件货值和申报币种为线路必填；商品净重可留空，原产国按系统申报设置校验。单箱不超过 68 kg。" />}
    <Form.List name="boxes">{(boxFields, { add, remove }) => <><div className="customer-manifest__heading"><span>箱号与申报明细</span><Button size="small" icon={<PlusOutlined />} onClick={() => { if (service && !service.allowsMultiPiece) { message.warning('当前供应商仅支持一票一件'); return; } add({ weightKg: '1.000', lengthCm: '20', widthCm: '15', heightCm: '10', items: [{ chineseName: '', englishName: '', itemWeightKg: '', originCountryCode: '', harmonizedCode: '', quantity: 1, unitDeclaredValue: '1.00', declaredValueCurrency: 'EUR' }] }); }}>新增箱号</Button></div>{boxFields.map((box, boxIndex) => <Card className="customer-manifest" key={box.key} size="small" title={`箱号 ${String(boxIndex + 1).padStart(3, '0')}`} extra={<Button type="text" danger disabled={boxFields.length === 1} icon={<DeleteOutlined />} onClick={() => remove(box.name)}>删除</Button>}><Row gutter={10}><Col span={5}><Form.Item name={[box.name, 'boxNo']} label="箱号（可选）" extra="留空后由系统生成"><Input /></Form.Item></Col><Col span={5}><Form.Item name={[box.name, 'weightKg']} label="实重 kg" rules={[{ required: true, message: '请填写箱子实重' }, { validator: async (_, value) => { if (value === undefined || value === null || value === '') return; if (!/^\d+(\.\d{1,3})?$/.test(String(value)) || Number(value) <= 0) throw new Error('实重必须为大于 0 的数字，最多 3 位小数，如 1.250'); } }]}><Input placeholder="例如 1.250" /></Form.Item></Col><Col span={5}><Form.Item name={[box.name, 'lengthCm']} label="长 cm" rules={[{ required: true }]}><Input /></Form.Item></Col><Col span={5}><Form.Item name={[box.name, 'widthCm']} label="宽 cm" rules={[{ required: true }]}><Input /></Form.Item></Col><Col span={4}><Form.Item name={[box.name, 'heightCm']} label="高 cm" rules={[{ required: true }]}><Input /></Form.Item></Col></Row><Form.List name={[box.name, 'items']}>{(itemFields, itemActions) => <>{isPanEurope && <Divider orientation="left" plain>泛欧跨境申报信息</Divider>}{itemFields.map((item) => <div className="customer-declaration" key={item.key}><Row gutter={10}><Col span={4}><Form.Item name={[item.name, 'chineseName']} label="中文品名" rules={declarationRules('chineseName', '中文品名')}><Input /></Form.Item></Col><Col span={4}><Form.Item name={[item.name, 'englishName']} label="英文品名" rules={declarationRules('englishName', '英文品名')}><Input /></Form.Item></Col><Col span={4}><Form.Item name={[item.name, 'material']} label="材质" rules={declarationRules('material', '材质')}><Input /></Form.Item></Col><Col span={3}><Form.Item name={[item.name, 'originCountryCode']} label="原产国" rules={declarationRules('originCountryCode', '原产国')}><Input /></Form.Item></Col><Col span={4}><Form.Item name={[item.name, 'harmonizedCode']} label="HS 编码" rules={declarationRules('harmonizedCode', 'HS 编码')}><Input /></Form.Item></Col><Col span={2}><Form.Item name={[item.name, 'quantity']} label="数量" rules={declarationRules('quantity', '数量')}><InputNumber min={1} style={{ width: '100%' }} /></Form.Item></Col><Col span={3}><Form.Item name={[item.name, 'unitDeclaredValue']} label="单件货值" rules={declarationRules('unitDeclaredValue', '单件货值')}><Input /></Form.Item></Col></Row><Row gutter={10}>{isPanEurope && <Col span={4}><Form.Item name={[item.name, 'itemWeightKg']} label="商品净重 kg" rules={declarationRules('itemWeightKg', '商品净重')}><Input /></Form.Item></Col>}<Col span={4}><Form.Item name={[item.name, 'declaredValueCurrency']} label="申报币种" rules={declarationRules('declaredValueCurrency', '申报币种')}><Select options={[{ value: 'EUR' }, { value: 'GBP' }]} /></Form.Item></Col><Col span={4} style={{ paddingTop: 30 }}><Button type="link" danger disabled={itemFields.length === 1} onClick={() => itemActions.remove(item.name)}>删除明细</Button></Col></Row></div>)}<Button type="dashed" block icon={<PlusOutlined />} onClick={() => itemActions.add({ itemWeightKg: '', quantity: 1, unitDeclaredValue: '1.00', declaredValueCurrency: 'EUR', originCountryCode: '' })}>新增申报明细</Button></>}</Form.List></Card>)}</>}</Form.List>
    <Space style={{ marginTop: 18 }}><Button onClick={() => void quoteOrder()}>试算</Button><Button type="primary" htmlType="submit">预扣并创建订单</Button></Space>{quote && <Descriptions className="customer-quote" bordered size="small" column={3} items={[
      { key: 'enteredWeight', label: '预估收费重', children: `${form.getFieldValue('estimatedChargeableKg')} kg` },
      { key: 'quotedWeight', label: '报价重量', children: `${quote.calculatedChargeableWeightsKg?.join(' + ') ?? '—'} kg` },
      { key: 'total', label: '预计应收', children: <b>{quote.currency} {quote.total}</b> },
    ]} />}
    <Modal title="确认预扣并创建订单" open={Boolean(pendingOrder)} zIndex={1300} okText="确认创建" cancelText="返回修改" confirmLoading={submitting} closable={!submitting} maskClosable={false} onOk={() => void confirmOrder()} onCancel={() => { if (!submitting) setPendingOrder(null); }}>
      {pendingOrder && <Descriptions size="small" column={1} items={[
        { key: 'entered', label: '将提交的预估收费重', children: `${pendingOrder.body.estimatedChargeableKg} kg` },
        { key: 'priced', label: '报价重量', children: `${pendingOrder.preview.calculatedChargeableWeightsKg?.join(' + ') ?? '—'} kg` },
        { key: 'total', label: '本次预扣', children: <b>{pendingOrder.preview.currency} {pendingOrder.preview.total}</b> },
      ]} />}
    </Modal>
    <Modal title="下单成功" open={Boolean(createdOrder)} zIndex={1400} okText="我知道了" onOk={() => { setCreatedOrder(null); void onDone(); }} onCancel={() => { setCreatedOrder(null); void onDone(); }} cancelButtonProps={{ style: { display: 'none' } }}>
      {createdOrder && <Space direction="vertical" size={4}><div>订单号：{createdOrder.orderNo}</div><div>预估收费重：{createdOrder.estimatedChargeableKg} kg</div><div>订单已完成预扣，正在等待面单生成。</div><Typography.Text type="secondary">可在订单列表查看面单状态，生成后下载或预览 PDF。</Typography.Text></Space>}
    </Modal>
    <Modal title="下单未成功" open={Boolean(submissionError)} zIndex={1500} okText="我知道了" onOk={() => setSubmissionError('')} onCancel={() => setSubmissionError('')} cancelButtonProps={{ style: { display: 'none' } }}><Typography.Text style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{submissionError}</Typography.Text></Modal>
  </Form>;
}

function CustomerOrderDetail({ order, onDownload }: { order: any; onDownload: (order: any, label: any) => Promise<void> }) {
  const address = order.recipientAddressRaw || [order.recipientAddressLine1, order.recipientAddressLine2, order.recipientAddressLine3].filter(Boolean).join('，');
  const show = (value: unknown) => value === null || value === undefined || value === '' ? '—' : String(value);
  return <Space direction="vertical" size="middle" style={{ width: '100%' }}>
    <Descriptions bordered size="small" column={{ xs: 1, sm: 2, md: 3 }} items={[
      { key: 'service', label: '服务类型', children: show(order.service?.name) },
      { key: 'country', label: '发往国家', children: show(order.recipientCountryCode) },
      { key: 'status', label: '提单状态', children: <Tag>{shipmentStatusLabel(order.shipmentStatus)}</Tag> },
      { key: 'dispatch', label: '面单状态', children: <Tag>{dispatchStatusLabel(order.dispatch?.status)}</Tag> },
      { key: 'feeStatus', label: '费用状态', children: feeStatusLabel(order.feeStatus) },
      { key: 'tracking', label: '转单号', children: show(order.carrierTrackingNumber) },
      { key: 'estimatedWeight', label: '预估收费重', children: `${show(order.estimatedChargeableKg)} kg` },
      { key: 'actualWeight', label: '供应商实重', children: order.supplierActualWeightKg == null ? '待供应商回传' : `${order.supplierActualWeightKg} kg` },
      { key: 'precharged', label: '已预扣费用', children: `${order.currency} ${order.prechargedAmount}` },
      { key: 'finalCharge', label: '最终应收费用', children: order.finalReceivableAmount == null ? '待确认' : `${order.currency} ${order.finalReceivableAmount}` },
      { key: 'reference', label: '客户参考号', children: show(order.clientReference) },
      { key: 'createdAt', label: '下单时间', children: new Date(order.createdAt).toLocaleString() },
    ]} />
    <Card size="small" title="面单"><Space direction="vertical" style={{ width: '100%' }}><Typography.Text>{order.dispatch?.message ?? '正在等待面单生成'}</Typography.Text>{order.labels?.map((label: any) => <Button key={label.id} onClick={() => void onDownload(order, label)}>下载 PDF · {label.box?.boxNo ?? label.trackingNumber ?? '整票'}</Button>)}</Space></Card>
    <Card size="small" title="收件人地址信息"><Descriptions size="small" column={{ xs: 1, sm: 2 }} items={[
      { key: 'name', label: '收件人', children: show(order.recipientName) },
      { key: 'company', label: '公司', children: show(order.recipientCompany) },
      { key: 'phone', label: '电话', children: show(order.recipientPhone) },
      { key: 'postcode', label: '邮编', children: show(order.recipientPostcode) },
      { key: 'city', label: '城市', children: show(order.recipientCity) },
      { key: 'state', label: '省/州', children: show(order.recipientState) },
      { key: 'address', label: '详细地址', children: show(address), span: 2 },
    ]} /></Card>
    <Card size="small" title={`货箱与申报信息 · ${order.boxes?.length ?? 0} 箱`}>
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>{(order.boxes ?? []).map((box: any) => <Card size="small" key={box.id} title={box.boxNo}>
        <Descriptions size="small" column={{ xs: 1, sm: 2, md: 3 }} items={[
          { key: 'tracking', label: '箱件转单号', children: show(box.carrierTrackingNumber) },
          { key: 'submittedWeight', label: '下单填报箱重', children: `${box.weightKg} kg` },
          { key: 'dimensions', label: '尺寸', children: `${box.lengthCm} × ${box.widthCm} × ${box.heightCm} cm` },
        ]} />
        <Table size="small" rowKey="id" pagination={false} scroll={{ x: 1000 }} dataSource={box.items ?? []} locale={{ emptyText: '暂无申报信息' }} columns={[
          { title: '中文品名', dataIndex: 'chineseName', render: show },
          { title: '英文品名', dataIndex: 'englishName', render: show },
          { title: '材质', dataIndex: 'material', render: show },
          { title: '原产国', dataIndex: 'originCountryCode', render: show },
          { title: 'HS 编码', dataIndex: 'harmonizedCode', render: show },
          { title: 'SKU', dataIndex: 'sku', render: show },
          { title: '数量', dataIndex: 'quantity', render: show },
          { title: '商品净重', dataIndex: 'itemWeightKg', render: (value: unknown) => value == null ? '—' : `${value} kg` },
          { title: '商品尺寸', render: (_: unknown, item: any) => [item.itemLengthCm, item.itemWidthCm, item.itemHeightCm].every((value) => value != null) ? `${item.itemLengthCm} × ${item.itemWidthCm} × ${item.itemHeightCm} cm` : '—' },
          { title: '单件货值', render: (_: unknown, item: any) => item.unitDeclaredValue == null ? '—' : `${item.declaredValueCurrency ?? ''} ${item.unitDeclaredValue}` },
        ]} />
      </Card>)}</Space>
    </Card>
  </Space>;
}

function Portal({ account, notifications, orderLive, request, refresh }: { account: any; notifications: any[]; orderLive: LiveOrders; request: (path: string, options?: RequestInit) => Promise<Response>; refresh: () => Promise<void> }) {
  const liveDetail = useLiveOrderDetail(request, '/customer/v1/orders');
  const orderDetail = liveDetail.detail;
  const [tracking, setTracking] = useState<any>(null); const [trackingLoading, setTrackingLoading] = useState(false);
  const [orderPage, setOrderPage] = useState(1);
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [copyOrders, setCopyOrders] = useState<any[] | null>(null);
  const [exportOrders, setExportOrders] = useState<any[] | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportResult, setExportResult] = useState<{ exportedCount: number; missingOrders: string[]; failures: BatchLabelFailure[] } | null>(null);
  const openOrderDetail = async (order: any) => { liveDetail.open(order.id); };
  const openTracking = async (order: any) => { setTrackingLoading(true); try { setTracking(await (await request(`/customer/v1/orders/${order.id}/tracking`)).json()); } catch (error) { showOperationError(error, `订单 ${order.orderNo} · 轨迹加载失败`); } finally { setTrackingLoading(false); } };
  const wallet = (currency: string) => account.wallets?.find((item: any) => item.currency === currency);
  const frozen = account.status === 'FROZEN';
  const unread = notifications.filter((item: any) => !item.readAt);
  const print = async (order: any, label: any) => { try { downloadPdf(await (await request(`/customer/v1/orders/${order.id}/labels/${label.id}/download`)).blob(), labelPdfFilename(label)); } catch (error) { showOperationError(error, `订单 ${order.orderNo} · 面单下载失败`); } };
  const stable = useStableOrders(orderLive.rows, orderPage === 1 && !selectedOrderIds.length && !exportOrders && !copyOrders && !liveDetail.id);
  const orders = stable.rows;
  const currentOrderPage = Math.min(orderPage, Math.max(1, Math.ceil(orders.length / 8)));
  const selectedOrders = orderLive.rows.filter(order => selectedOrderIds.includes(order.id));
  const copyValues = async (values: string[], label: string) => {
    if (!values.length) { message.warning(`所选订单没有可复制的${label}`); return; }
    try { await navigator.clipboard.writeText(values.join(' ')); message.success(`已复制 ${values.length} 个${label}`); }
    catch (error) { showOperationError(error, `${label}复制失败`); }
  };
  const openExport = () => { setExportResult(null); setExportProgress(0); setExportOrders([...selectedOrders]); };
  const exportTotal = exportOrders?.reduce((count, order) => count + (order.labels?.length ?? 0), 0) ?? 0;
  const exportLabels = async () => {
    if (!exportOrders?.length || exportBusy) return;
    setExportBusy(true); setExportProgress(0);
    try {
      const result = await buildLabelArchive(exportOrders, async (order, label) => {
        try {
          const response: Response = await request(`/customer/v1/orders/${order.id}/labels/${label.id}/download`);
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (!bytes.length) throw new Error('面单文件为空');
          const isPdf = response.headers.get('Content-Type')?.toLowerCase().includes('pdf') || String.fromCharCode(...bytes.slice(0, 4)) === '%PDF';
          return { bytes, extension: isPdf ? 'pdf' as const : 'bin' as const };
        } finally { setExportProgress((count) => count + 1); }
      });
      if (result.archive) downloadFile(new Blob([new Uint8Array(result.archive)], { type: 'application/zip' }), `movix-labels-${new Date().toISOString().slice(0, 10)}.zip`);
      setExportResult({ exportedCount: result.exportedCount, missingOrders: result.missingOrders, failures: result.failures });
    } catch (error) { showOperationError(error, '批量导出面单失败'); }
    finally { setExportBusy(false); }
  };
  const markRead = async (notificationId: string) => { try { await request(`/customer/v1/notifications/${notificationId}/read`, { method: 'POST' }); await refresh(); } catch (error) { showOperationError(error); } };
  return <><section className="customer-hero"><div><span className="customer-eyebrow">ACCOUNT DESK / {account.customerNo}</span><Typography.Title>你好，{account.contactName || account.username}。</Typography.Title><Typography.Paragraph>{frozen ? '账户当前已冻结。你可以查看余额、资金流水和已有订单；如需恢复下单，请联系管理员。' : '账户余额、订单进度与面单文件集中在这里处理。'}</Typography.Paragraph></div><div className={`customer-status ${frozen ? 'customer-status--hold' : ''}`}><b>{frozen ? 'HOLD' : 'ACTIVE'}</b><span>{frozen ? '可查看已有订单与资金记录' : '可使用已启用服务下单'}</span></div></section>
    {unread.length > 0 && <Alert className="customer-alert" type="warning" showIcon message={`你有 ${unread.length} 条未读账户提醒`} description="请查看下方站内消息，并按提示联系管理员处理余额问题。" />}
    <Row gutter={18}><Col xs={24} md={12}><Card className="customer-wallet customer-wallet--eur" title="EUR 账户余额" extra={<Tag color="blue">EUR</Tag>}><Statistic value={Number(wallet('EUR')?.balance ?? 0)} precision={2} prefix="€" /><Typography.Text type="secondary">最近更新：{wallet('EUR')?.updatedAt ? new Date(wallet('EUR').updatedAt).toLocaleString() : '—'}</Typography.Text></Card></Col><Col xs={24} md={12}><Card className="customer-wallet customer-wallet--gbp" title="GBP 账户余额" extra={<Tag color="purple">GBP</Tag>}><Statistic value={Number(wallet('GBP')?.balance ?? 0)} precision={2} prefix="£" /><Typography.Text type="secondary">最近更新：{wallet('GBP')?.updatedAt ? new Date(wallet('GBP').updatedAt).toLocaleString() : '—'}</Typography.Text></Card></Col></Row>
    <Row gutter={18} className="customer-section"><Col xs={24} lg={14}><Card title={<Space><BellOutlined />账户提醒</Space>} extra={<Tag>{notifications.length} 条</Tag>}>{notifications.length ? <List dataSource={notifications} locale={{ emptyText: '暂无提醒' }} renderItem={(item: any) => <List.Item actions={!item.readAt ? [<Button key="read" type="link" onClick={() => void markRead(item.id)}>标为已读</Button>] : undefined}><List.Item.Meta title={<Space>{item.title}<Tag color={item.readAt ? 'default' : 'orange'}>{item.readAt ? '已读' : '未读'}</Tag></Space>} description={<>{item.content}<br /><Typography.Text type="secondary">{new Date(item.createdAt).toLocaleString()}</Typography.Text></>} /></List.Item>} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无账户提醒" />}</Card></Col><Col xs={24} lg={10}><Card title={<Space><WalletOutlined />近期资金流水</Space>}><Table size="small" rowKey="id" pagination={false} dataSource={(account.wallets ?? []).flatMap((item: any) => item.ledgers?.map((ledger: any) => ({ ...ledger, currency: item.currency })) ?? []).sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, 8)} columns={[{ title: '币种', dataIndex: 'currency' }, { title: '金额', dataIndex: 'amount' }, { title: '类型', dataIndex: 'type', render: (value: string) => walletLedgerLabels[value] ?? value ?? '—' }, { title: '时间', dataIndex: 'createdAt', render: (value) => new Date(value).toLocaleDateString() }]} /></Card></Col></Row>
    <CustomerRecharges request={request} />
    <Card className="customer-section customer-orders" title={<Space><FileTextOutlined />近期订单</Space>}>
      <Space wrap style={{ marginBottom: 12 }}>
        <Typography.Text type={orderLive.error ? 'warning' : 'secondary'}>{orderLive.error ? '同步暂时中断，保留当前列表并自动重试' : orderLive.syncedAt ? `自动同步中 · 最近更新 ${orderLive.syncedAt.toLocaleTimeString()}` : '正在加载订单'}</Typography.Text>
        <Button size="small" loading={orderLive.busy} onClick={() => void orderLive.refresh()}>刷新列表</Button>
        {stable.pending.length > 0 && <Button size="small" type="primary" disabled={!!selectedOrderIds.length || exportBusy} onClick={() => { stable.admitNew(); setOrderPage(1); }}>有 {stable.pending.length} 笔新订单，点击查看</Button>}
      </Space>
      {orderLive.error && <Alert type="warning" showIcon message={orderLive.error} style={{ marginBottom: 12 }} />}
      <div className="customer-order-batch-bar">
        <Space wrap size={10}>
          <Typography.Text>已选 <b>{selectedOrders.length}</b> 票</Typography.Text>
          <Button disabled={!selectedOrders.length || exportBusy} onClick={() => setCopyOrders([...selectedOrders])}>复制</Button>
          <Button disabled={!selectedOrders.length || exportBusy} onClick={openExport}>导出面单</Button>
          {selectedOrders.length > 0 && <Button type="link" onClick={() => setSelectedOrderIds([])}>清空选择</Button>}
        </Space>
        <Typography.Text type="secondary">表头勾选框选择当前页</Typography.Text>
      </div>
      <Table loading={!orderLive.loaded && orderLive.busy} rowKey="id" dataSource={orders} rowSelection={{ selectedRowKeys: selectedOrderIds, preserveSelectedRowKeys: true, onChange: (keys) => setSelectedOrderIds(keys.map(String)), columnWidth: 42 }} pagination={{ current: currentOrderPage, pageSize: 8, onChange: (nextPage) => { setOrderPage(nextPage); setSelectedOrderIds([]); } }} locale={{ emptyText: '暂无订单' }} scroll={{ x: 1580 }} columns={[
        { title: '运单号', dataIndex: 'orderNo', width: 210, render: (value, order: any) => <><div className="customer-order-number">{value}</div>{order.clientReference && <Typography.Text type="secondary" style={{ display: 'block', fontSize: 12, overflowWrap: 'anywhere' }} title="客户参考号">{order.clientReference}</Typography.Text>}</> },
        { title: '转单号', dataIndex: 'carrierTrackingNumber', width: 145, render: (value: string | null) => value || '—' },
        { title: '服务', className: 'customer-order-service', render: (_, order: any) => order.service?.name },
        { title: '目的国家', dataIndex: 'recipientCountryCode' },
        { title: '预扣', className: 'customer-order-precharge', render: (_, order: any) => `${order.currency} ${order.prechargedAmount}` },
        { title: '订单状态', dataIndex: 'shipmentStatus', render: (value) => <Tag>{shipmentStatusLabel(value)}</Tag> },
        { title: '面单生成状态', render: (_, order: any) => <Tag color={order.dispatch?.status === 'READY' ? 'green' : order.dispatch?.status === 'PAUSED' ? 'gold' : ['FAILED', 'UNKNOWN', 'STALLED', 'BLOCKED'].includes(order.dispatch?.status) ? 'red' : 'processing'}>{dispatchStatusLabel(order.dispatch?.status)}</Tag> },
        { title: '轨迹状态', render: (_, order: any) => <Space direction="vertical" size={0}><Tag>{trackingStatusLabel(order.shipmentStatus === 'CANCELLED' ? 'CANCELLED' : order.tracking?.status)}</Tag><Typography.Text type="secondary" style={{ fontSize: 11 }}>{order.tracking?.lastSyncedAt ? new Date(order.tracking.lastSyncedAt).toLocaleString() : '尚未同步'}</Typography.Text></Space> },
        { title: '生成说明', width: 260, render: (_, order: any) => ['FAILED', 'UNKNOWN', 'STALLED', 'BLOCKED'].includes(order.dispatch?.status) ? <Space direction="vertical" size={0}><span>{order.dispatch?.message ?? '面单未生成'}</span><Button size="small" type="link" onClick={(event) => { event.stopPropagation(); showDispatchError(order); }}>查看原因</Button></Space> : order.dispatch?.message ?? '订单已受理，等待面单生成' },
        { title: '费用状态', dataIndex: 'feeStatus', render: (value) => <Tag>{feeStatusLabel(value)}</Tag> },
        { title: '面单', render: (_, order: any) => order.labels?.length ? order.labels.map((label: any) => <Button key={label.id} type="link" onClick={() => void print(order, label)}>下载 PDF · {label.box?.boxNo ?? label.trackingNumber}</Button>) : '—' },
        { title: '操作', render: (_, order: any) => <Space><Button type="link" loading={liveDetail.loading && liveDetail.id === order.id} onClick={() => void openOrderDetail(order)}>查看详情</Button><Button type="link" loading={trackingLoading} onClick={() => void openTracking(order)}>查看轨迹</Button></Space> },
      ]} />
    </Card>
    <Modal open={Boolean(copyOrders)} title={`复制所选运单 · ${copyOrders?.length ?? 0} 票`} footer={<Button onClick={() => setCopyOrders(null)}>关闭</Button>} onCancel={() => setCopyOrders(null)}>
      <Typography.Paragraph type="secondary">号码之间用空格分隔。</Typography.Paragraph>
      <Space direction="vertical" style={{ width: '100%' }}>
        <Button block onClick={() => void copyValues((copyOrders ?? []).map((order) => order.orderNo).filter(Boolean), '运单号')}>复制运单号</Button>
        <Button block disabled={!copyOrders?.some((order) => order.carrierTrackingNumber)} onClick={() => void copyValues((copyOrders ?? []).map((order) => order.carrierTrackingNumber).filter(Boolean), '转单号')}>复制转单号</Button>
        {!!copyOrders?.some((order) => !order.carrierTrackingNumber) && <Typography.Text type="secondary">暂无转单号的订单会在复制转单号时跳过。</Typography.Text>}
      </Space>
    </Modal>
    <Modal open={Boolean(exportOrders)} title={`批量导出面单 · ${exportOrders?.length ?? 0} 票`} closable={!exportBusy} maskClosable={!exportBusy} keyboard={!exportBusy} onCancel={() => { if (!exportBusy) setExportOrders(null); }} footer={<Space><Button disabled={exportBusy} onClick={() => setExportOrders(null)}>关闭</Button>{!exportResult && <Button type="primary" loading={exportBusy} disabled={!exportTotal} onClick={() => void exportLabels()}>导出 ZIP</Button>}</Space>}>
      <Typography.Paragraph>所选订单共有 {exportTotal} 张可用面单。每票订单的面单 PDF 会存入 ZIP 文件；整票 PDF 可能包含多页。</Typography.Paragraph>
      {exportBusy && <Typography.Text type="secondary">正在下载 {exportProgress} / {exportTotal} 张面单…</Typography.Text>}
      {!exportBusy && !exportResult && !exportTotal && <Alert type="warning" showIcon message="所选订单尚无可导出的面单" />}
      {exportResult && <Space direction="vertical" style={{ width: '100%' }}>
        <Alert type={exportResult.failures.length || exportResult.missingOrders.length ? 'warning' : 'success'} showIcon message={exportResult.exportedCount ? `已导出 ${exportResult.exportedCount} 张面单` : '没有成功导出的面单'} description={exportResult.exportedCount ? 'ZIP 文件已开始下载。' : '请查看下面的失败或缺失情况。'} />
        {exportResult.missingOrders.length > 0 && <Typography.Text>尚无面单：{exportResult.missingOrders.join('、')}</Typography.Text>}
        {exportResult.failures.map((item, index) => <Typography.Text key={`${item.orderNo}-${item.labelName}-${index}`} type="danger">{item.orderNo} · {item.labelName}：{item.reason}</Typography.Text>)}
      </Space>}
    </Modal>
    <Modal open={!!liveDetail.id} onCancel={liveDetail.close} footer={<Button onClick={liveDetail.close}>关闭</Button>} title={`提单详情 · ${orderDetail?.orderNo ?? ''}`} width={980}>
      <Spin spinning={liveDetail.loading && !liveDetail.error}><div style={{ minHeight: 80 }}>{liveDetail.error && <Alert type="warning" showIcon message={`详情同步暂时中断：${liveDetail.error}`} style={{ marginBottom: 12 }} />}{orderDetail && <CustomerOrderDetail order={orderDetail} onDownload={print} />}</div></Spin>
    </Modal>
    <Modal open={Boolean(tracking)} onCancel={() => setTracking(null)} footer={<Button onClick={() => setTracking(null)}>关闭</Button>} title={`物流轨迹 · ${tracking?.shipment_id ?? ''}`} width={760}><Space direction="vertical" style={{ width: '100%' }}><Space><Tag>{trackingStatusLabel(tracking?.status)}</Tag><Typography.Text type="secondary">最后同步：{tracking?.last_synced_at ? new Date(tracking.last_synced_at).toLocaleString() : '尚未同步'}</Typography.Text></Space>{tracking?.message && <Typography.Text type="secondary">{tracking.message}</Typography.Text>}{tracking?.packages?.length ? tracking.packages.map((item: any) => <div className="customer-tracking-package" key={item.tracking_number}><b>{item.box_no ?? '整票'} · {item.tracking_number}</b><Tag style={{ marginLeft: 8 }}>{trackingStatusLabel(item.status)}</Tag>{item.events.length ? <div className="customer-tracking-events">{item.events.map((event: any, index: number) => <div className="customer-tracking-event" key={`${event.occurred_at}-${event.carrier_status_code}-${index}`}><time>{new Date(event.occurred_at).toLocaleString()}</time><div><b>{trackingStatusLabel(event.status)}</b> · {event.description}<small>{[event.city, event.state, event.country_code].filter(Boolean).join(' · ')}</small></div></div>)}</div> : <Typography.Paragraph type="secondary">承运商暂未提供扫描记录</Typography.Paragraph>}</div>) : <Typography.Text type="secondary">面单生成后，系统将自动同步承运商轨迹。</Typography.Text>}</Space></Modal>
  </>;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConfigProvider theme={customerTheme}>
      <CustomerApp />
    </ConfigProvider>
  </StrictMode>,
);
