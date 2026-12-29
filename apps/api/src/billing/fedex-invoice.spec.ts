import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as XLSX from 'xlsx';
import { readFedExInvoice } from './fedex-invoice';
import { fedexFeeBreakdown } from './fedex-fees';

function workbook(mainAmount = '12.10', invoiceTaxes = '2.10', duplicate = false) {
  const headers = [
    'FedEx Invoice Number', 'Bill to Currency', 'Original Amount Due', 'Total Taxes',
    'Air Waybill Number', 'Master Air Waybill Number', 'MPS Package Tracking ID', 'Pieces',
    'Actual Weight', 'Actual Weight Units', 'Rated Weight Amount', 'Rated Weight Units',
    'Air Waybill Total Amount', 'Air Waybill Charge Label', 'Air Waybill Charge Amount',
    'Air Waybill Charge Label', 'Air Waybill Charge Amount', 'Air Waybill Charge Label', 'Air Waybill Charge Amount',
  ];
  const parent = ['INV-TEST', 'EUR', '12.10', invoiceTaxes, '00001234', '00001234', '', 2, 8, 'K', 12, 'K', mainAmount,
    'Transportation', '15.00', 'Discount', '-5.00', 'Nederland BTW 21.%', '2.10'];
  const result = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(result, XLSX.utils.aoa_to_sheet([
    headers, parent,
    ['INV-TEST', '', '', '', '00001234', '00001234', '00001234', '', 5, 'kgs', 6, 'kgs'],
    ['INV-TEST', '', '', '', '00001234', '00001234', '00001235', '', '', '', 6, 'kgs'],
    ...(duplicate ? [parent] : []),
  ]), 'Data');
  return XLSX.write(result, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

test('FedEx 多件货按主运单归票并保留包裹，未税成本扣除税额', () => {
  const { currency, rows } = readFedExInvoice(workbook());
  assert.equal(currency, 'EUR');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.trackingNumber, '00001234');
  assert.equal(rows[0]!.supplierActualWeightKg, '8.000');
  assert.equal(rows[0]!.finalChargeableWeightKg, '12.000');
  assert.equal(rows[0]!.supplierFinalCost, '10.00');
  assert.equal(rows[0]!.rawData.grossAmount, '12.10');
  assert.deepEqual(rows[0]!.rawData.packages, [
    { lineNo: 3, trackingNumber: '00001234', actualWeightKg: '5.000', chargeableWeightKg: '6.000' },
    { lineNo: 4, trackingNumber: '00001235', actualWeightKg: null, chargeableWeightKg: '6.000' },
  ]);
});

test('FedEx 主行重复或费用加总冲突时保留待核对明细，发票税额异常时拒绝导入', () => {
  assert.match(readFedExInvoice(workbook('12.10', '2.10', true)).rows[0]!.matchIssue!, /多条账单主行/);
  assert.match(readFedExInvoice(workbook('12.20')).rows[0]!.matchIssue!, /明细合计与整票金额不一致/);
  assert.throws(() => readFedExInvoice(workbook('12.10', '2.11')), /Total Taxes 与明细合计不一致/);
});

test('FedEx 新出现的费用名称进入待分类，原始金额和税额保留', () => {
  const source = XLSX.read(workbook(), { type: 'buffer' });
  source.Sheets.Data.N2.v = 'New carrier charge';
  const result = readFedExInvoice(XLSX.write(source, { type: 'buffer', bookType: 'xlsx' }));
  assert.match(result.rows[0]!.matchIssue!, /待分类费用/);
  assert.equal(result.rows[0]!.supplierFinalCost, '10.00');
  assert.equal(result.rows[0]!.rawData.taxAmount, '2.10');
});

test('附加费按名称读取相邻金额，列位置变化仍可识别并记录原始单元格', () => {
  const source = XLSX.read(workbook(), { type: 'buffer' });
  const sheet = source.Sheets.Data;
  sheet.AK1 = { t: 's', v: 'Air Waybill Charge Label' };
  sheet.AL1 = { t: 's', v: 'Air Waybill Charge Amount' };
  sheet.AK2 = { t: 's', v: "Add'l Handling-Dimension" };
  sheet.AL2 = { t: 'n', v: 12.34 };
  sheet.CW1 = { t: 's', v: 'Air Waybill Charge Label' };
  sheet.CX1 = { t: 's', v: 'Air Waybill Charge Amount' };
  sheet.CW2 = { t: 's', v: 'Buiten het afleveringsgebied Tier B' };
  sheet.CX2 = { t: 'n', v: 6.78 };
  sheet.C2 = { t: 'n', v: 31.22 };
  sheet.M2 = { t: 'n', v: 31.22 };
  sheet['!ref'] = 'A1:CX4';
  const result = readFedExInvoice(XLSX.write(source, { type: 'buffer', bookType: 'xlsx' }));
  const row = result.rows[0]!;
  assert.equal(row.matchIssue, undefined);
  assert.equal(row.supplierFinalCost, '29.12');
  const breakdown = fedexFeeBreakdown(row.rawData)!;
  assert.equal(breakdown.surcharges, '19.12');
  assert.deepEqual(breakdown.items.filter((item) => item.category === 'SURCHARGE'), [
    { label: "Add'l Handling-Dimension", amount: '12.34', isTax: false, lineNo: 2, labelColumn: 'AK', amountColumn: 'AL', category: 'SURCHARGE', code: 'AHS_DIMENSION', name: '超标尺寸附加费' },
    { label: 'Buiten het afleveringsgebied Tier B', amount: '6.78', isTax: false, lineNo: 2, labelColumn: 'CW', amountColumn: 'CX', category: 'SURCHARGE', code: 'ODA_B', name: '偏远派送费（Tier B）' },
  ]);
});

test('附加费空金额保留为缺失并标记成本不完整，明确0保持0而非缺失', () => {
  const source = XLSX.read(workbook(), { type: 'buffer' });
  source.Sheets.Data.T1 = { t: 's', v: 'Air Waybill Charge Label' };
  source.Sheets.Data.U1 = { t: 's', v: 'Air Waybill Charge Amount' };
  source.Sheets.Data.T2 = { t: 's', v: "Add'l Handling-Weight" };
  source.Sheets.Data['!ref'] = 'A1:U4';
  source.Sheets.Data.M2.v = 15.10; source.Sheets.Data.C2.v = 15.10;
  const row = readFedExInvoice(XLSX.write(source, { type: 'buffer', bookType: 'xlsx' })).rows[0]!;
  assert.equal(row.matchIssue, undefined); assert.equal(row.supplierFinalCost, undefined);
  assert.equal(row.rawData.supplierCostIncomplete, true); assert.equal(fedexFeeBreakdown(row.rawData)!.items.at(-1)!.amount, null);
  source.Sheets.Data.U2 = { t: 'n', v: 0 }; source.Sheets.Data.M2.v = 12.10; source.Sheets.Data.C2.v = 12.10;
  const zero = readFedExInvoice(XLSX.write(source, { type: 'buffer', bookType: 'xlsx' })).rows[0]!;
  assert.equal(zero.supplierFinalCost, '10.00'); assert.equal(fedexFeeBreakdown(zero.rawData)!.items.at(-1)!.amount, '0.00');
});
