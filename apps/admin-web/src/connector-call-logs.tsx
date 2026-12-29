import { useEffect, useState } from 'react';
import { Alert, Button, Space, Table, Tag, Typography } from 'antd';
import { errorText } from './error-dialog';

export function ConnectorCallLogs({ orderId, request }: { orderId: string; request: (path: string, options?: RequestInit) => Promise<Response> }) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ items: any[]; total: number }>({ items: [], total: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError('');
    void (async () => {
      try {
        const response = await request(`/admin/v1/orders/${encodeURIComponent(orderId)}/connector-logs?page=${page}&pageSize=20`);
        const data = await response.json();
        if (!cancelled) setResult(data);
      } catch (failure) { if (!cancelled) setError(errorText(failure)); }
      finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [orderId, page, revision, request]);
  return <Space direction="vertical" style={{ width: '100%' }}>
    <Space><Typography.Text type="secondary">接口日志保留 30 天。展开记录可查看请求、供应商响应和错误原因；凭据及面单二进制内容已隐藏。</Typography.Text><Button size="small" loading={loading} onClick={() => setRevision(value => value + 1)}>刷新日志</Button></Space>
    {error && <Alert type="error" showIcon message={error} />}
    <Table rowKey="id" size="small" loading={loading} dataSource={result.items} scroll={{ x: 700 }} pagination={{ current: page, pageSize: 20, total: result.total, showSizeChanger: false, onChange: setPage }} columns={[
      { title: '接口', dataIndex: 'driverCode' }, { title: '操作', dataIndex: 'operation' },
      { title: '结果', render: (_, call: any) => <Tag color={call.status === 'SUCCESS' ? 'green' : 'red'}>{call.status === 'SUCCESS' ? '成功' : call.errorMessage?.startsWith('请求已开始') ? '等待响应' : '失败'}</Tag> },
      { title: 'HTTP', dataIndex: 'httpStatus' }, { title: '时间', dataIndex: 'createdAt', render: value => new Date(value).toLocaleString() }, { title: '错误原因', dataIndex: 'errorMessage' },
    ]} expandable={{ expandedRowRender: (call: any) => <>
      <Typography.Text strong>请求信息</Typography.Text><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 400, overflow: 'auto' }}>{JSON.stringify(call.requestPayload, null, 2)}</pre>
      <Typography.Text strong>供应商响应</Typography.Text><pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 400, overflow: 'auto' }}>{call.responsePayload == null ? '未取得响应' : JSON.stringify(call.responsePayload, null, 2)}</pre>
    </> }} />
  </Space>;
}
