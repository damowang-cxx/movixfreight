import { useEffect, useState } from 'react';
import { Alert, Button, Card, Col, Form, Input, Modal, Row, Select, Space, Switch, Table, Tag, Typography, message } from 'antd';
import { showOperationError } from './error-dialog';

export const surchargeLabels: Record<string, string> = { AHS_WEIGHT: '超重附加费', AHS_DIMENSION: '超标尺寸附加费', OVERSIZE: '超长／超大尺寸附加费' };

export function SurchargeDetails({ items = [], currency }: { items?: any[]; currency: string }) {
  return <Table size="small" rowKey="code" pagination={false} dataSource={items} locale={{ emptyText: '未命中超重／尺寸附加费' }} scroll={{ x: 600 }} columns={[
    { title: '附加费', dataIndex: 'name' },
    { title: '命中箱序号', dataIndex: 'matchedBoxes', render: (v) => v?.join('、') },
    { title: '数量', dataIndex: 'quantity' },
    { title: '成本', dataIndex: 'cost', render: (v) => `${currency} ${v}` },
    { title: '客户报价', dataIndex: 'price', render: (v) => `${currency} ${v}` },
    { title: '触发公式', dataIndex: 'formula', render: (v) => <span style={{ whiteSpace: 'pre-wrap' }}>{v}</span> },
  ]} />;
}

export function SurchargeManagement({ data, request }: { data: any; request: any }) {
  const [services, setServices] = useState<any[]>([]);
  const [supplierId, setSupplierId] = useState<string>();
  const [editing, setEditing] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm();
  const load = async () => { try { setServices(await (await request('/admin/v1/pricing/surcharges')).json()); } catch (e) { showOperationError(e); } };
  useEffect(() => { void load(); }, []);
  const edit = (service: any) => {
    setEditing(service);
    form.setFieldsValue({ rules: (service.overweightRule?.version === 1 ? service.overweightRule.rules : []).map((rule: any) => ({ ...rule, levels: Object.entries(rule.levelPrices ?? {}).map(([levelId, price]) => ({ levelId, price })) })) });
  };
  const save = async (value: any) => {
    setBusy(true);
    try {
      const rules = (value.rules ?? []).map(({ levels = [], ...rule }: any) => {
        if (new Set(levels.map((item: any) => item.levelId)).size !== levels.length) throw new Error('同一规则的客户等级不能重复');
        return { ...rule, levelPrices: Object.fromEntries(levels.map((item: any) => [item.levelId, item.price])) };
      });
      await request(`/admin/v1/pricing/surcharges/${editing.id}`, { method: 'PATCH', body: JSON.stringify({ rules }) });
      message.success('附加费规则已保存'); setEditing(null); await load();
    } catch (e) { showOperationError(e); } finally { setBusy(false); }
  };
  const amountRules = [{ required: true, pattern: /^\d{1,10}(\.\d{1,2})?$/, message: '请输入非负金额，最多两位小数' }];
  return <section className="workspace-panel">
    <Typography.Title level={2}>附加费</Typography.Title>
    <Typography.Paragraph type="secondary">按供应商与服务维护超重、超标尺寸和超长费用。成本价与客户报价分别设置，命中客户等级报价时优先采用等级价。</Typography.Paragraph>
    <Select allowClear placeholder="筛选供应商" style={{ width: 280, marginBottom: 16 }} value={supplierId} onChange={setSupplierId} options={(data.suppliers ?? []).map((s: any) => ({ value: s.id, label: s.name }))} />
    <Table rowKey="id" dataSource={services.filter(s => !supplierId || s.supplierId === supplierId)} columns={[
      { title: '供应商', render: (_, s: any) => s.supplier?.name }, { title: '服务', dataIndex: 'name' }, { title: '币种', dataIndex: 'currency' },
      { title: '已启用规则', render: (_, s: any) => s.overweightRule?.rules?.filter((r: any) => r.enabled).map((r: any) => <Tag key={r.code}>{surchargeLabels[r.code]}</Tag>) ?? '—' },
      { title: '操作', render: (_, s: any) => <Button onClick={() => edit(s)}>设置附加费</Button> },
    ]} />
    <Modal title={`附加费 · ${editing?.supplier?.name ?? ''} / ${editing?.name ?? ''}`} open={Boolean(editing)} width={960} onCancel={() => { if (!busy) setEditing(null); }} footer={null}>
      <Alert type="info" showIcon message="每行一个公式，任一行满足即命中；不同费用可累加。每箱收费按命中箱数计费，每票收费只收一次。" description={<>
        重量单位 kg，尺寸单位 cm；{'{actual_volume}'} 为 m³，{'{volume}'} 为材积重 kg，{'{chargeable_weight}'} 为该箱进位后的收费重。尺寸按录入长宽高检测。<br />
        有效值：{'{weight} {length} {width} {height} {actual_volume} {volume} {chargeable_weight}'}<br />
        运算符：{'or and > >= < <= == + - * / ( )'}，有效值之间用空格隔开。<br />
        示例：{'{length} + {width} * 2 + {height} * 2 > 300'}。已下单订单保留原规则快照。
      </>} style={{ marginBottom: 16 }} />
      <Form form={form} layout="vertical" onFinish={save}>
        <Form.List name="rules">{(fields, { add, remove }) => <>
          {fields.map(field => <Card key={field.key} size="small" style={{ marginBottom: 12 }} extra={<Button danger onClick={() => remove(field.name)}>移除此规则</Button>}>
            <Row gutter={12}>
              <Col span={10}><Form.Item name={[field.name, 'code']} label="费用类型" rules={[{ required: true }]}><Select options={Object.entries(surchargeLabels).map(([value, label]) => ({ value, label }))} /></Form.Item></Col>
              <Col span={8}><Form.Item name={[field.name, 'unit']} label="收费方式" rules={[{ required: true }]}><Select options={[{ value: 'PER_BOX', label: '每命中一箱' }, { value: 'PER_SHIPMENT', label: '每票一次' }]} /></Form.Item></Col>
              <Col span={6}><Form.Item name={[field.name, 'enabled']} label="启用" valuePropName="checked"><Switch /></Form.Item></Col>
            </Row>
            <Form.Item name={[field.name, 'formula']} label="触发公式" rules={[{ required: true }]}><Input.TextArea rows={3} placeholder="{weight} > 31.5" /></Form.Item>
            <Row gutter={12}>
              <Col span={12}><Form.Item name={[field.name, 'cost']} label={`供应商成本价（${editing?.currency}）`} rules={amountRules}><Input /></Form.Item></Col>
              <Col span={12}><Form.Item name={[field.name, 'price']} label={`默认客户报价（${editing?.currency}）`} rules={amountRules}><Input /></Form.Item></Col>
            </Row>
            <Form.List name={[field.name, 'levels']}>{(levels, actions) => <>
              {levels.map(level => <Space key={level.key} align="baseline">
                <Form.Item name={[level.name, 'levelId']} rules={[{ required: true }]}><Select placeholder="客户等级" style={{ width: 220 }} options={(data.customerLevels ?? []).filter((l: any) => l.enabled).map((l: any) => ({ value: l.id, label: l.name }))} /></Form.Item>
                <Form.Item name={[level.name, 'price']} rules={amountRules}><Input placeholder="等级报价" /></Form.Item>
                <Button onClick={() => actions.remove(level.name)}>移除等级价</Button>
              </Space>)}
              <Button onClick={() => actions.add()}>添加客户等级报价</Button>
            </>}</Form.List>
          </Card>)}
          <Button disabled={fields.length >= 3} onClick={() => add({ enabled: true, unit: 'PER_BOX', cost: '0.00', price: '0.00', levels: [] })}>添加附加费规则</Button>
        </>}</Form.List>
        <Button style={{ marginLeft: 12 }} type="primary" htmlType="submit" loading={busy}>保存规则</Button>
      </Form>
    </Modal>
  </section>;
}
