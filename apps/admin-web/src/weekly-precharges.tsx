import { DownloadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Form, Input, Select, Typography, message } from 'antd';
import { useState } from 'react';
import { errorText } from './error-dialog';
import { orderDateTime } from './order-list-filters';

type WeeklyPrechargeSelection = { customerId: string; currency: 'EUR' | 'GBP'; startDate: string; endDate: string };
type Customer = { id: string; username: string; customerNo: string };
type Props = { customers: Customer[]; request: (path: string) => Promise<Response> };

function previousWeekDates() {
  const localDate = orderDateTime(new Date(), true).replaceAll('/', '-');
  const day = new Date(`${localDate}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7 - 1);
  const endDate = day.toISOString().slice(0, 10);
  day.setUTCDate(day.getUTCDate() - 6);
  return { startDate: day.toISOString().slice(0, 10), endDate };
}

export function WeeklyPrecharges({ customers, request }: Props) {
  const [form] = Form.useForm<WeeklyPrechargeSelection>();
  const [defaultDates] = useState(previousWeekDates);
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
    <Card title="运单预扣明细" style={{ maxWidth: 640 }}>
      <Typography.Paragraph type="secondary">按北京时间的下单日期筛选，包含开始日和结束日。默认选中上周一至周日，金额取下单时的实际预扣。</Typography.Paragraph>
      <Form<WeeklyPrechargeSelection> form={form} initialValues={defaultDates} layout="vertical" disabled={busy}
        onFinish={download} onValuesChange={() => setFailure('')}>
        <div className="billing-form-grid">
          <Form.Item name="customerId" label="客户" rules={[{ required: true, message: '请选择客户' }]}>
            <Select showSearch optionFilterProp="label" placeholder="选择客户" options={customers.map(customer => ({ value: customer.id, label: `${customer.username}（${customer.customerNo}）` }))} />
          </Form.Item>
          <Form.Item name="currency" label="币种" rules={[{ required: true, message: '请选择币种' }]}>
            <Select placeholder="选择币种" options={[{ value: 'EUR', label: 'EUR（欧元）' }, { value: 'GBP', label: 'GBP（英镑）' }]} />
          </Form.Item>
          <Form.Item name="startDate" label="开始日期" rules={[{ required: true, message: '请选择开始日期' }]}>
            <Input type="date" />
          </Form.Item>
          <Form.Item name="endDate" label="结束日期（含当天）" dependencies={['startDate']} rules={[
            { required: true, message: '请选择结束日期' },
            ({ getFieldValue }) => ({
              validator: (_, value?: string) => value && getFieldValue('startDate') > value
                ? Promise.reject(new Error('开始日期不能晚于结束日期')) : Promise.resolve(),
            }),
          ]}>
            <Input type="date" />
          </Form.Item>
        </div>
        {failure && <Alert showIcon type="error" message={failure} style={{ marginBottom: 16 }} />}
        <Button htmlType="submit" type="primary" icon={<DownloadOutlined />} loading={busy}>导出 Excel</Button>
      </Form>
    </Card>
  </section>;
}
