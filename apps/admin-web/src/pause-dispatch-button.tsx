import { useState } from 'react';
import { Alert, Button, Modal, Typography, message } from 'antd';
import { errorText, showOperationError } from './error-dialog';

export function PauseDispatchButton({ order, request, onPaused }: {
  order: { id: string; orderNo: string; dispatch?: { pauseAllowed?: boolean } };
  request: (path: string, options?: RequestInit) => Promise<Response>;
  onPaused: (orderId: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!order.dispatch?.pauseAllowed) return null;
  const pause = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await (await request(`/admin/v1/orders/${encodeURIComponent(order.id)}/dispatch/pause`, { method: 'POST' })).json();
      if (result.paused !== true) throw new Error('服务器未确认暂停成功，请刷新订单状态后核查');
    } catch (failure) { setError(errorText(failure)); setBusy(false); return; }
    setOpen(false); setBusy(false);
    message.success('面单任务已暂停，订单转为待核查');
    try { await onPaused(order.id); }
    catch (failure) { showOperationError(failure, '任务已暂停，页面刷新失败，请重新打开订单'); }
  };
  return <>
    <Button size="small" onClick={() => { setError(''); setOpen(true); }}>暂停面单任务</Button>
    <Modal open={open} title={`暂停面单任务 · ${order.orderNo}`} okText="确认暂停" cancelText="返回" confirmLoading={busy} closable={!busy} maskClosable={!busy} keyboard={!busy} onCancel={() => { if (!busy) setOpen(false); }} onOk={() => void pause()}>
      <Typography.Paragraph>暂停后不再自动领取或轮询面单，订单转为待核查，该任务不再阻挡部署。</Typography.Paragraph>
      <Alert type="warning" showIcon message="已发送的供应商请求无法撤回" description="暂停不会取消供应商订单或退回预扣款。请先核查供应商结果，再决定后续处理；请勿重复提单。" />
      {error && <Alert style={{ marginTop: 12 }} type="error" showIcon message={error} />}
    </Modal>
  </>;
}
