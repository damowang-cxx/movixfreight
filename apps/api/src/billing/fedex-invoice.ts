import { BadRequestException } from '@nestjs/common';
import { Currency, Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import { summarizeFedExFees } from './fedex-fees';

type Cell = string | number | boolean | null;
type BillRow = {
  lineNo: number;
  trackingNumber?: string;
  supplierActualWeightKg?: string;
  finalChargeableWeightKg?: string;
  supplierFinalCost?: string;
  currency: Currency;
  matchIssue?: string;
  rawData: Record<string, unknown>;
};

const maxRows = 20_000;
const feeLabel = 'Air Waybill Charge Label';
const feeAmount = 'Air Waybill Charge Amount';
const taxLabel = /\b(?:BTW|VAT|TVA|MwSt|IVA|GST|HST|USt|tax)\b/i;

function decimal(value: Cell | undefined, name: string) {
  const text = String(value ?? '').trim();
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text)) throw new Error(`${name}无效`);
  return new Prisma.Decimal(text.replaceAll(',', ''));
}

function money(value: Cell | undefined, name: string) {
  const amount = decimal(value, name);
  if (amount.decimalPlaces() > 2 || amount.abs().gte('10000000000000000')) throw new Error(`${name}超出金额精度`);
  return amount;
}

function weight(value: string, unit: string, name: string) {
  if (!value) return undefined;
  const amount = decimal(value, name);
  if (amount.isNegative() || amount.gte('1000000000')) throw new Error(`${name}超出重量范围`);
  if (/^(K|KG|KGS)$/i.test(unit)) return amount.toFixed(3);
  if (/^(L|LB|LBS)$/i.test(unit)) return amount.mul('0.45359237').toFixed(3);
  throw new Error(`${name}的重量单位无法识别`);
}

export function readFedExInvoice(buffer: Buffer): { currency: Currency; rows: BillRow[] } {
  let workbook: XLSX.WorkBook;
  try {
    if (buffer.readUInt32LE(0) !== 0x04034b50) throw new Error('xlsx signature');
    workbook = XLSX.read(buffer, { type: 'buffer', sheetRows: maxRows + 2, cellFormula: false, cellHTML: false });
  } catch {
    throw new BadRequestException('无法读取 Excel，请上传 FedEx 导出的 .xlsx 文件');
  }
  const sheet = workbook.Sheets.Data ?? workbook.Sheets[workbook.SheetNames[0]];
  const range = sheet?.['!fullref'] ?? sheet?.['!ref'];
  if (!range) throw new BadRequestException('Excel 中没有 FedEx 账单明细');
  const bounds = XLSX.utils.decode_range(range);
  if (bounds.e.r > maxRows || bounds.e.c >= 256) throw new BadRequestException('FedEx 账单最多支持 20,000 行明细和 256 列');
  const [headers, ...entries] = XLSX.utils.sheet_to_json<Cell[]>(sheet, { header: 1, range: 0, defval: null, blankrows: true });
  const names = (headers ?? []).map((value) => String(value ?? '').trim());
  const required = ['FedEx Invoice Number', 'Bill to Currency', 'Air Waybill Number', 'Master Air Waybill Number',
    'MPS Package Tracking ID', 'Actual Weight', 'Actual Weight Units', 'Rated Weight Amount', 'Rated Weight Units',
    'Air Waybill Total Amount', feeLabel, feeAmount];
  if (!required.every((name) => names.includes(name))) throw new BadRequestException('Excel 缺少 FedEx 运输账单表头，请上传原始明细');

  const columns = new Map(names.map((name, index) => [name, index]));
  const text = (row: Cell[], name: string) => String(row[columns.get(name) ?? -1] ?? '').trim();
  const invoiceNumbers = new Set(entries.map((row) => text(row, 'FedEx Invoice Number')).filter(Boolean));
  const currencies = new Set(entries.map((row) => text(row, 'Bill to Currency').toUpperCase()).filter(Boolean));
  const [invoiceNumber] = invoiceNumbers;
  const [currency] = currencies;
  if (invoiceNumbers.size !== 1 || currencies.size !== 1 || (currency !== 'EUR' && currency !== 'GBP')) {
    throw new BadRequestException('每个文件须包含一个 FedEx 发票号和一种账单币种（EUR 或 GBP）');
  }

  const groups = new Map<string, Array<{ row: Cell[]; lineNo: number }>>();
  entries.forEach((row, index) => {
    if (!row.some((value) => value != null && value !== '')) return;
    const tracking = text(row, 'Air Waybill Number');
    const master = text(row, 'Master Air Waybill Number');
    const packageId = text(row, 'MPS Package Tracking ID');
    const key = (packageId ? master || tracking : tracking) || `#${index + 2}`;
    const group = groups.get(key) ?? [];
    group.push({ row, lineNo: index + 2 });
    groups.set(key, group);
  });

  const feeColumns = names.flatMap((name, index) => name === feeLabel && names[index + 1] === feeAmount ? [index] : []);
  let grossTotal = new Prisma.Decimal(0);
  let taxTotal = new Prisma.Decimal(0);
  const rows: BillRow[] = [];
  for (const [key, group] of groups) {
    const parents = group.filter(({ row }) => !text(row, 'MPS Package Tracking ID'));
    const main = parents[0] ?? group[0]!;
    const trackingNumber = key.startsWith('#') ? undefined : key;
    const result: BillRow = {
      lineNo: main.lineNo, trackingNumber, currency,
      rawData: {
        source: 'fedex-xlsx', invoiceNumber, sheet: sheet === workbook.Sheets.Data ? 'Data' : workbook.SheetNames[0],
        excelRows: group.map(({ lineNo }) => lineNo),
        packageCount: text(main.row, 'Pieces'),
        billToAccount: text(main.row, 'Bill to Account Number'),
        invoiceDate: text(main.row, 'Invoice Date'),
      },
    };
    try {
      if (!trackingNumber) throw new Error('缺少主运单号');
      if (parents.length !== 1) throw new Error(parents.length ? '同一运单有多条账单主行' : '缺少整票账单主行');
      result.supplierActualWeightKg = weight(text(main.row, 'Actual Weight'), text(main.row, 'Actual Weight Units'), '实重');
      result.finalChargeableWeightKg = weight(text(main.row, 'Rated Weight Amount'), text(main.row, 'Rated Weight Units'), '收费重');
      const gross = money(text(main.row, 'Air Waybill Total Amount'), '整票金额');
      let breakdownTotal = new Prisma.Decimal(0);
      let tax = new Prisma.Decimal(0);
      const fees = feeColumns.flatMap((column) => {
        const label = String(main.row[column] ?? '').trim();
        const value = String(main.row[column + 1] ?? '').trim();
        if (!label && !value) return [];
        if (!label) throw new Error('费用缺少名称');
        const amount = value ? money(value, label) : null;
        if (amount == null && summarizeFedExFees([{ label, amount: null }]).items[0]?.category !== 'SURCHARGE') throw new Error(`${label}的金额缺失`);
        const isTax = taxLabel.test(label);
        if (amount != null) breakdownTotal = breakdownTotal.plus(amount);
        if (isTax && amount != null) tax = tax.plus(amount);
        return [{
          label, amount: amount?.toFixed(2) ?? null, isTax, lineNo: main.lineNo,
          labelColumn: XLSX.utils.encode_col(column), amountColumn: XLSX.utils.encode_col(column + 1),
        }];
      });
      Object.assign(result.rawData, { grossAmount: gross.toFixed(2), taxAmount: tax.toFixed(2), fees });
      if (!fees.some(fee => fee.amount == null) && !gross.eq(breakdownTotal)) throw new Error('费用明细合计与整票金额不一致');
      if (fees.some(fee => fee.amount == null)) Object.assign(result.rawData, { supplierCostIncomplete: true, knownFeeTotal: breakdownTotal.toFixed(2) });
      const packageIds = new Set<string>();
      const packages = group.filter((entry) => entry !== main).map(({ row, lineNo }) => {
        const packageTrackingNumber = text(row, 'MPS Package Tracking ID');
        if (packageIds.has(packageTrackingNumber)) throw new Error('同一运单有重复包裹号');
        packageIds.add(packageTrackingNumber);
        return {
          lineNo, trackingNumber: packageTrackingNumber,
          actualWeightKg: weight(text(row, 'Actual Weight'), text(row, 'Actual Weight Units'), '包裹实重') ?? null,
          chargeableWeightKg: weight(text(row, 'Rated Weight Amount'), text(row, 'Rated Weight Units'), '包裹收费重') ?? null,
        };
      });
      result.rawData.packages = packages;
      const breakdown = summarizeFedExFees(fees);
      result.supplierFinalCost = breakdown.hasMissingAmounts ? undefined : breakdown.total;
      const unclassified = breakdown.items.filter((fee) => fee.category === 'UNKNOWN');
      if (unclassified.length) result.matchIssue = `Excel 第 ${main.lineNo} 行存在待分类费用：${unclassified.map((fee) => fee.label).join('、')}`;
      grossTotal = grossTotal.plus(gross);
      taxTotal = taxTotal.plus(tax);
    } catch (error) {
      result.matchIssue = `Excel 第 ${main.lineNo} 行：${(error as Error).message}`;
    }
    rows.push(result);
  }
  if (!rows.length) throw new BadRequestException('Excel 中没有 FedEx 账单明细');

  // 发票级字段在明细中重复，仅用来校验整张发票。
  if (!rows.some((row) => row.matchIssue)) {
    for (const [name, total] of [['Original Amount Due', grossTotal], ['Total Taxes', taxTotal]] as const) {
      const values = new Set(entries.map((row) => text(row, name)).filter(Boolean));
      if (!values.size) continue;
      try {
        if ([...values].some((value) => !money(value, name).eq(total))) throw new Error('invoice total mismatch');
      } catch {
        throw new BadRequestException(`FedEx 发票的 ${name} 与明细合计不一致，请核对原始账单`);
      }
    }
  }
  return { currency, rows };
}
