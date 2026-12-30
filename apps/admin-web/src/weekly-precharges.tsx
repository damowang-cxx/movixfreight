import { DownloadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Form, Select, Typography, message } from 'antd';
import { useState } from 'react';
import { errorText } from './error-dialog';

type WeeklyPrechargeSelection = { customerId: string; currency: 'EUR' | 'GBP' };
type Customer = { id: string; username: string; customerNo: string };
type Props = { customers: Customer[]; request: (path: string) => Promise<Response> };

export function WeeklyPrecharges({ customers, request }: Props) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [notice, holder] = message.useMessage();

  const download = async (selection: WeeklyPrechargeSelection) => {
    setBusy(true);
    setFailure('');
    try {
      const query = new URLSearchParams(selection);
      const response = await request(`/admin/v1/billing/weekly-precharges/export?${query}`);
      const filename = response.headers.get('Content-Disposition')?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
      const link = document.createElement('a');
      link.download = filename ? decodeURIComponent(filename) : `周预结算单-${selection.currency}.xlsx`;
      const url = URL.createObjectURL(await response.blob());
      link.href = url;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      notice.success('周预结算单已导出');
    } catch (error) {
      setFailure(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  return <section className="workspace-panel">
    {holder}
    <Typography.Title level={2}>每周出账</Typography.Title>
    <Card title="上周运单预扣明细" style={{ maxWidth: 640 }}>
      <Typography.Paragraph type="secondary">按北京时间筛选上周一至周日下单的运单，金额取下单时的实际预扣。</Typography.Paragraph>
      <Form<WeeklyPrechargeSelection> layout="vertical" disabled={busy} onFinish={download} onValuesChange={() => setFailure('')}>
        <div className="billing-form-grid">
          <Form.Item name="customerId" label="客户" rules={[{ required: true, message: '请选择客户' }]}>
            <Select showSearch optionFilterProp="label" placeholder="选择客户" options={customers.map(customer => ({ value: customer.id, label: `${customer.username}（${customer.customerNo}）` }))} />
          </Form.Item>
          <Form.Item name="currency" label="币种" rules={[{ required: true, message: '请选择币种' }]}>
            <Select placeholder="选择币种" options={[{ value: 'EUR', label: 'EUR（欧元）' }, { value: 'GBP', label: 'GBP（英镑）' }]} />
          </Form.Item>
        </div>
        {failure && <Alert showIcon type="error" message={failure} style={{ marginBottom: 16 }} />}
        <Button htmlType="submit" type="primary" icon={<DownloadOutlined />} loading={busy}>导出 Excel</Button>
      </Form>
    </Card>
  </section>;
}
