import assert from 'node:assert/strict';
import test from 'node:test';
import { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import { profitMatrixCosts } from './profit-matrix-costs';
import { PricingService } from './pricing.service';

const from = new Date('2026-01-01');
const to = new Date('2026-12-31');
const d = (value: number) => new Prisma.Decimal(value);
const cost = (id: string, code: string, amount: number) => ({ id, carrierServiceCode: code, status: 'ACTIVE', versionNo: id, currency: 'GBP', effectiveFrom: from, effectiveTo: to, minBoxes: 1, maxBoxes: null, minWeightKg: d(0), maxWeightKg: null, countries: [{ countryCode: 'GB', country: { chineseName: '英国' } }], rows: [{ countryCode: 'GB', postcodeRuleStart: '', tiers: [{ minKg: d(0), maxKg: d(100), billingUnit: 'PER_SHIPMENT', fixedAmount: d(amount) }] }] });
const ordinary = cost('ordinary', '001', 5);
const remote = cost('remote', '002', 8);
const version = { id: 'p1', versionNo: 'profit', currency: 'GBP', effectiveFrom: from, effectiveTo: to, defaultMode: 'FIXED_AMOUNT', defaultValue: d(1), rows: [], sourceCostVersion: ordinary };

test('DPD matrix includes both service costs and excludes other currencies, statuses and date ranges', () => {
  const costs = [remote, ordinary, { ...remote, id: 'disabled', status: 'DISABLED' }, { ...remote, id: 'draft', status: 'DRAFT' }, { ...remote, id: 'eur', currency: 'EUR' }, { ...remote, id: 'future', effectiveFrom: new Date('2027-01-01') }];
  assert.deepEqual(profitMatrixCosts('NEXTSLS_DPD_UK', version, costs, ordinary).map(row => row.id), ['ordinary', 'remote']);
  assert.deepEqual(profitMatrixCosts('FEDEX_RELAY', version, costs, ordinary).map(row => row.id), ['ordinary']);
  assert.deepEqual(profitMatrixCosts('FEDEX_RELAY', version, costs, null), []);
});

test('DPD export includes 001 and 002 prices in separate sheets despite the stored preview source being 001', async () => {
  const pricing = new PricingService({ serviceProfitVersion: { findUnique: async () => ({ ...version, service: { supplier: { driverCode: 'NEXTSLS_DPD_UK', costVersions: [ordinary, remote] } } }) } } as any);
  const exported = await pricing.profitMatrixExport('p1');
  const workbook = XLSX.read(exported.content, { type: 'buffer' });
  assert.deepEqual(workbook.SheetNames, ['001-1', '002-2']);
  const first = XLSX.utils.sheet_to_json<any[]>(workbook.Sheets['001-1']!, { header: 1 });
  const second = XLSX.utils.sheet_to_json<any[]>(workbook.Sheets['002-2']!, { header: 1 });
  assert.equal(first[1][2], '6.0000');
  assert.equal(second[1][2], '9.0000');
});

test('other drivers retain the single selected cost matrix export', async () => {
  const pricing = new PricingService({ serviceProfitVersion: { findUnique: async () => ({ ...version, sourceCostVersion: { ...ordinary, carrierServiceCode: null }, service: { supplier: { driverCode: 'FEDEX_RELAY', costVersions: [] } } }) } } as any);
  const exported = await pricing.profitMatrixExport('p1');
  assert.deepEqual(XLSX.read(exported.content, { type: 'buffer' }).SheetNames, ['利润价格矩阵']);
});
