import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as XLSX from 'xlsx';
import { importTemplateHeaders, normalizeImportHeaders, parseRecords } from '../src/customer-order-import';

const row = { '客户参考号': ' ERP-001 ', '服务代码': 'SERVICE', '收件人': 'Test', '国家': 'NL', '邮编': '1012JS', '城市': 'Amsterdam', '地址': 'Dam 1', '预估收费重(kg)': '1', '箱号': 'BOX-1', '长(cm)': '20', '宽(cm)': '15', '高(cm)': '10' };

test('Excel 模板必填表头改为客户参考号，实际工作簿往返解析后正确合票和保存参考号', () => {
  const headers = importTemplateHeaders(null);
  assert.equal(headers[0], '客户参考号*');
  assert.ok(!headers.some(header => header.includes('导入订单号')));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([headers, headers.map(header => row[header.replace(/\*$/, '') as keyof typeof row] ?? ''), headers.map(header => row[header.replace(/\*$/, '') as keyof typeof row] ?? '')]), '订单导入');
  const loaded = XLSX.read(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }));
  const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(loaded.Sheets['订单导入'], { defval: '' }).map(normalizeImportHeaders);
  const result = parseRecords(records);
  assert.deepEqual(result.errors, []);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].order.clientReference, 'ERP-001');
  assert.equal(result.rows[0].order.boxes.length, 1);
  assert.equal(result.rows[0].order.boxes[0].items.length, 2);
});

test('客户参考号空缺和超长会报错，旧导入订单号表头可兼容读取', () => {
  assert.match(parseRecords([{ ...row, '客户参考号': ' ' }]).errors[0].error!, /缺少客户参考号/);
  assert.match(parseRecords([{ ...row, '客户参考号': 'A'.repeat(101) }]).errors[0].error!, /100/);
  const { '客户参考号': reference, ...other } = row;
  const old = normalizeImportHeaders({ ...other, '导入订单号*': reference });
  assert.equal(parseRecords([old]).rows[0].order.clientReference, 'ERP-001');
  assert.throws(() => normalizeImportHeaders({ '客户参考号*': 'A', '导入订单号': 'B' }), /重复表头/);
});
