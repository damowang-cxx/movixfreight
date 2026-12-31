import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Prisma } from '@prisma/client';
import { ShipmentOperationsService } from './shipment-operations.service';
import { OrdersService } from './orders.service';
import { ProductsService } from '../products/products.service';
import { ShipmentDispatchQueueService } from '../open-api/shipment-dispatch-queue.service';
import { OpenApiShipmentsService } from '../open-api/open-api-shipments.service';
import { CreateOpenShipmentDto } from '../open-api/dto/create-open-shipment.dto';
import { UpsOfficialConfig } from '../connectors/ups-official.config';
import { profile, upsOrder } from '../../test/ups-fixtures';
import { routeFieldSchema } from '../connectors/connector-drivers.registry';
import { CustomerImportOrdersDto } from './customer-orders.controller';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

function orderHarness() {
  const wallet = { id: 'wallet1', currency: 'EUR', balance: new Prisma.Decimal(100) }; let saved: any; const savedOrders: any[] = []; const ledgers: any[] = []; let enqueues = 0; let quotes = 0;
  const requiredFields = new Set<string>();
  const pricing: any = { resolveDestinationCountry: async (v: string) => v === '荷兰' ? 'NL' : v.toUpperCase(), quote: async () => { quotes++; return { total: '10', currency: 'EUR', surchargeItems: [], surchargeSnapshot: { rules: [] } }; } };
  const resolved: any = { shipperCountryCode: 'BE', accountFingerprint: 'hash', supplier: { id: 'supplier1', code: 'UPS1', driverCode: 'UPS_OFFICIAL', environment: 'PRODUCTION' }, service: { id: 'service1', code: 'UPS_STANDARD', minPieces: 1, allowsMultiPiece: true, measurementMethod: 'PER_BOX' }, route: { id: 'route1', code: 'STANDARD', routeType: 'DEFAULT', carrierServiceType: '11', fieldSchema: routeFieldSchema('UPS_OFFICIAL', 'NONE', {}) } };
  const products: any = { resolveOrderRoute: async (_id: string, country: string, allowSandbox: boolean) => { if (country !== 'NL' || resolved.supplier.environment === 'SANDBOX' && !allowSandbox) throw new Error('无可用路由'); return resolved; }, resolvePublicServiceRoute: async (_id: string, country: string) => { if (!['NL', '荷兰'].includes(country) || resolved.supplier.environment !== 'PRODUCTION') throw new Error('服务不可用'); return resolved; } };
  products.resolveCustomerOrderRoute = (id: string, country: string) => products.resolveOrderRoute(id, country, false);
  pricing.quoteForCustomerUse = pricing.quote;
  const db: any = { order: { findUnique: async ({ where }: any) => savedOrders.find((order) => order.idempotencyKey === where.idempotencyKey || order.id === where.id) ?? null, findFirst: async ({ where }: any) => [...savedOrders].reverse().find((order) => order.customerId === where.customerId && order.idempotencyKey.startsWith(where.idempotencyKey.startsWith)) ?? null, findUniqueOrThrow: async () => saved, create: async ({ data }: any) => { saved = { id: `order${savedOrders.length + 1}`, ...data }; savedOrders.push(saved); return saved; } }, service: { findUnique: async ({ where }: any) => where.code === 'UPS_STANDARD' ? { id: 'service1' } : null, findFirst: async () => ({ id: 'service1', supplierId: 'supplier1' }) }, openApiIdempotencyRecord: { findUnique: async () => null, create: async () => ({}) }, customer: { findUnique: async () => ({ id: 'customer1', status: 'NORMAL', wallets: [wallet] }) }, customerWallet: { update: async ({ data }: any) => Object.assign(wallet, data) }, walletLedger: { create: async ({ data }: any) => ledgers.push(data) }, $transaction: async (cb: any, options: any) => { assert.equal(options.isolationLevel, 'Serializable'); return cb(db); } };
  const svc = new OrdersService(db, pricing, { evaluateInTransaction: async () => {} } as any, { requiredDeclarationFields: async () => [...requiredFields] } as any, products, { enqueue: async () => { enqueues++; } } as any);
  const o = upsOrder(); const input: any = { clientReference: 'ERP-TEST-001', supplierId: 'supplier1', idempotencyKey: 'key1', recipientName: o.recipientName, recipientPhone: o.recipientPhone, recipientCountryCode: '荷兰', recipientCity: o.recipientCity, recipientPostcode: o.recipientPostcode, recipientAddress: 'ABCDEFGHIJKLMNOPQRSTUVW 12', estimatedChargeableKg: '2', boxes: o.boxes.map(({ id, ...box }) => ({ ...box, boxNo: undefined })) };
  return { svc, db, products, input, wallet, ledgers, resolved, requiredFields, saved: () => saved, savedOrders, counts: () => ({ enqueues, quotes }) };
}

test('手工建单、Excel 预校验与提交、Open API 都执行当前全局申报必填配置', async () => {
  const h = orderHarness();
  h.requiredFields.add('originCountryCode');
  await assert.rejects(h.svc.createForCustomer('customer1', h.input), /缺少原产国/);
  await assert.rejects(h.svc.createForAdmin('customer1', h.input), /缺少原产国/);
  const adminRow = { rowNo: 2, customerId: 'customer1', order: h.input };
  assert.match((await h.svc.previewImportForAdmin([adminRow]))[0].error ?? '', /缺少原产国/);
  assert.match((await h.svc.importForAdmin('orders.xlsx', [adminRow]))[0].error ?? '', /缺少原产国/);
  const { supplierId: _supplierId, idempotencyKey: _idempotencyKey, ...order } = h.input;
  const customerRow = { rowNo: 2, serviceCode: 'UPS_STANDARD', order };
  assert.match((await h.svc.previewImportForCustomer('customer1', 'orders.xlsx', [customerRow]))[0].error ?? '', /缺少原产国/);
  assert.match((await h.svc.importForCustomer('customer1', 'orders.xlsx', [customerRow]))[0].error ?? '', /缺少原产国/);

  const shipment = { client_reference: 'ERP-TEST-001', service: 'UPS_STANDARD', parcel_count: 1, declaration_currency: 'EUR', to_address: { name: 'Test Recipient', city: 'Amsterdam', country: 'NL', postcode: '1012JS', tel: '+31207654321', address_1: 'Dam 1' }, parcels: [{ client_weight: 1, client_length: 20, client_width: 15, client_height: 10, declarations: [{ name_en: 'Phone case' }] }] };
  const open = new OpenApiShipmentsService(h.db, h.svc, { resolveDestinationCountry: async () => 'NL' } as any, {} as any);
  await assert.rejects(open.create({ customerId: 'customer1' } as any, 'new-key', { shipment } as any), /缺少原产国/);
  assert.equal(h.saved(), undefined);
  assert.equal(h.ledgers.length, 0);
  assert.equal(h.counts().quotes, 0);
});

test('Open API 申报币种可随系统配置关闭，线路仍可单独要求', async () => {
  const shipment = { client_reference: 'ERP-TEST-001', service: 'UPS_STANDARD', parcel_count: 1, to_address: { name: 'Test Recipient', city: 'Amsterdam', country: 'NL', postcode: '1012JS', tel: '+31207654321', address_1: 'Dam 1' }, parcels: [{ client_weight: 1, client_length: 20, client_width: 15, client_height: 10, declarations: [{ name_en: 'Phone case' }] }] };
  assert.equal((await validate(plainToInstance(CreateOpenShipmentDto, { shipment }), { whitelist: true, forbidNonWhitelisted: true })).length, 0);
  const h = orderHarness();
  const open = new OpenApiShipmentsService(h.db, h.svc, { resolveDestinationCountry: async () => 'NL' } as any, {} as any);
  await open.create({ customerId: 'customer1' } as any, 'currency-optional', { shipment } as any);
  assert.equal(h.saved().boxes.create[0].items.create[0].declaredValueCurrency, null);
  const required = orderHarness(); required.requiredFields.add('declaredValueCurrency');
  await assert.rejects(required.svc.createForCustomer('customer1', required.input), /缺少申报币种/);
  const routeRequired = orderHarness(); routeRequired.resolved.route.fieldSchema.declarationRequired.push('declaredValueCurrency');
  await assert.rejects(routeRequired.svc.createForCustomer('customer1', routeRequired.input), /缺少申报币种/);
});

test('全局非必填字段被线路要求时，预校验说明要求来源', async () => {
  const h = orderHarness();
  h.resolved.route.fieldSchema.declarationRequired.push('originCountryCode');
  const { supplierId: _supplierId, idempotencyKey: _idempotencyKey, ...order } = h.input;
  const result = await h.svc.previewImportForCustomer('customer1', 'orders.xlsx', [{ rowNo: 2, serviceCode: 'UPS_STANDARD', order }]);
  assert.match(result[0].error ?? '', /缺少原产国.*所选线路强制要求/);
  assert.equal(h.counts().quotes, 0);
});

test('系统设置中的每个可配置申报字段都在建单前校验', async () => {
  const fields: Array<[string, string]> = [['chineseName', '中文品名'], ['englishName', '英文品名'], ['material', '材质'], ['originCountryCode', '原产国'], ['harmonizedCode', 'HS 编码'], ['quantity', '申报数量'], ['unitDeclaredValue', '申报单价'], ['declaredValueCurrency', '申报币种']];
  for (const [field, label] of fields) {
    const h = orderHarness();
    h.requiredFields.add(field);
    h.resolved.supplier.driverCode = 'TEST_DRIVER';
    h.input.recipientAddress = 'Dam 1';
    const item: any = { chineseName: '样品', englishName: 'Sample', material: 'Plastic', originCountryCode: 'CN', harmonizedCode: '392690', quantity: 1, unitDeclaredValue: '1.00', declaredValueCurrency: 'EUR' };
    delete item[field];
    h.input.boxes[0].items = [item];
    await assert.rejects(h.svc.createForCustomer('customer1', h.input), (error: any) => error.message.includes(label), field);
    assert.equal(h.saved(), undefined);
    assert.equal(h.counts().quotes, 0);
  }
});
test('admin, portal and Excel use same UPS preflight, normalized address, precharge and one durable task', async () => {
  for (const entry of ['admin', 'portal', 'excel']) {
    const h = orderHarness();
    if (entry === 'admin') await h.svc.createForAdmin('customer1', h.input);
    if (entry === 'portal') await h.svc.createForCustomer('customer1', h.input);
    if (entry === 'excel') { const preview = await h.svc.previewImportForAdmin([{ rowNo: 1, customerId: 'customer1', order: h.input }]); assert.equal(preview[0].status, 'READY'); await h.svc.importForAdmin('fixture.xlsx', [{ rowNo: 1, customerId: 'customer1', order: h.input }]); }
    assert.equal(h.wallet.balance.toString(), '90'); assert.equal(h.ledgers.length, 1); assert.equal(h.saved().dispatchJob.create.status, 'PENDING');
    assert.equal(h.saved().supplierRouteSnapshot.shipperCountryCode, 'BE');
    assert.equal(h.saved().recipientAddressLine1, 'ABCDEFGHIJKLMNOPQRSTUVW 12'); assert.equal(h.saved().recipientCountryCode, 'NL');
    assert.equal(h.saved().supplierRouteSnapshot.packageOrder.length, 2); assert.ok(h.saved().boxes.create[0].boxNo.startsWith('ORD-'));
    assert.equal(h.counts().enqueues, 1);
  }
});
test('customer Excel import resolves public service code, previews cumulative balance and replays without recharging', async () => {
  const h = orderHarness();
  const { supplierId: _supplierId, idempotencyKey: _idempotencyKey, ...order } = h.input;
  const row = { rowNo: 2, serviceCode: 'UPS_STANDARD', order };
  const preview = await h.svc.previewImportForCustomer('customer1', 'orders.xlsx', [row]);
  assert.equal(preview[0].status, 'READY', JSON.stringify(preview));
  assert.equal(preview[0].estimatedReceivable, '10');
  const first = await h.svc.importForCustomer('customer1', 'orders.xlsx', [row]);
  const second = await h.svc.importForCustomer('customer1', 'orders.xlsx', [row]);
  assert.equal(first[0].status, 'CREATED');
  assert.equal(second[0].orderNo, first[0].orderNo);
  assert.equal((await h.svc.previewImportForCustomer('customer1', 'orders.xlsx', [row]))[0].status, 'ALREADY_CREATED');
  assert.equal(h.ledgers.length, 1);
  assert.equal(h.counts().enqueues, 1);
  assert.equal(h.saved().supplierRouteSnapshot.packageOrder.length, 2);
  const low = orderHarness(); low.wallet.balance = new Prisma.Decimal(15);
  const lowPreview = await low.svc.previewImportForCustomer('customer1', 'orders.xlsx', [row, { ...row, rowNo: 3 }]);
  assert.deepEqual(lowPreview.map(item => item.status), ['READY', 'ERROR']);
  assert.equal(low.ledgers.length, 0);
  const sandbox = orderHarness(); sandbox.resolved.supplier.environment = 'SANDBOX';
  assert.equal((await sandbox.svc.previewImportForCustomer('customer1', 'orders.xlsx', [row]))[0].status, 'ERROR');
  assert.equal((await sandbox.svc.importForCustomer('customer1', 'orders.xlsx', [row]))[0].status, 'ERROR');
  assert.equal(sandbox.ledgers.length, 0);
  assert.equal((await h.svc.previewImportForCustomer('customer1', 'other.xlsx', [{ ...row, serviceCode: 'PRIVATE' }]))[0].status, 'ERROR');
});

test('customer Excel re-import creates new orders only after cancellation and keeps the new attempt idempotent', async () => {
  const h = orderHarness();
  const { supplierId: _supplierId, idempotencyKey: _idempotencyKey, ...order } = h.input;
  const rows = [
    { rowNo: 2, serviceCode: 'UPS_STANDARD', order: { ...order, clientReference: 'IMPORT-A' } },
    { rowNo: 10, serviceCode: 'UPS_STANDARD', order: { ...order, clientReference: 'IMPORT-B' } },
  ];
  const first = await h.svc.importForCustomer('customer1', 'orders.xlsx', rows);
  assert.deepEqual(first.map((item) => item.status), ['CREATED', 'CREATED']);
  assert.deepEqual((await h.svc.previewImportForCustomer('customer1', 'orders.xlsx', rows)).map((item) => item.status), ['ALREADY_CREATED', 'ALREADY_CREATED']);

  h.savedOrders.forEach((item) => { item.shipmentStatus = 'CANCELLED'; });
  const preview = await h.svc.previewImportForCustomer('customer1', 'orders.xlsx', rows);
  assert.deepEqual(preview.map((item) => item.status), ['READY', 'READY']);
  assert.match(preview[0].message ?? '', /此前订单已取消/);
  const second = await h.svc.importForCustomer('customer1', 'orders.xlsx', rows);
  assert.deepEqual(second.map((item) => item.status), ['CREATED', 'CREATED']);
  assert.notEqual(second[0].orderNo, first[0].orderNo);
  assert.notEqual(second[1].orderNo, first[1].orderNo);
  assert.equal(h.savedOrders.length, 4);
  assert.equal(h.ledgers.length, 4);
  assert.equal(h.wallet.balance.toString(), '60');

  const replay = await h.svc.importForCustomer('customer1', 'orders.xlsx', rows);
  assert.deepEqual(replay.map((item) => item.orderNo), second.map((item) => item.orderNo));
  assert.deepEqual((await h.svc.previewImportForCustomer('customer1', 'orders.xlsx', rows)).map((item) => item.status), ['ALREADY_CREATED', 'ALREADY_CREATED']);
  assert.equal(h.savedOrders.length, 4);
  assert.equal(h.ledgers.length, 4);

  h.savedOrders[2].shipmentStatus = 'CANCELLED';
  assert.deepEqual((await h.svc.previewImportForCustomer('customer1', 'orders.xlsx', rows)).map((item) => item.status), ['READY', 'ALREADY_CREATED']);
  const third = await h.svc.importForCustomer('customer1', 'orders.xlsx', rows);
  assert.notEqual(third[0].orderNo, second[0].orderNo);
  assert.equal(third[1].orderNo, second[1].orderNo);
  assert.equal(h.savedOrders.length, 5);
  assert.equal(h.ledgers.length, 5);
});

test('cancelled order displays cancelled dispatch status even when a label was generated earlier', () => {
  const h = orderHarness();
  const job = { status: 'COMPLETED', stage: 'READY', reasonCode: 'LABEL_READY', publicMessage: '面单已生成', updatedAt: new Date() };
  const order: any = { shipmentStatus: 'GENERATED', labels: [{ id: 'label1' }], dispatchJob: job };
  assert.equal(h.svc.dispatchSummary(order, false).status, 'READY');
  order.shipmentStatus = 'CANCELLED';
  for (const admin of [false, true]) {
    const status = h.svc.dispatchSummary(order, admin);
    assert.equal(status.status, 'CANCELLED');
    assert.equal(status.message, '订单已取消');
    assert.equal(status.reasonCode, 'ORDER_CANCELLED');
  }
});
test('customer Excel DTO rejects customer and supplier overrides while accepting nested order data', async () => {
  const h = orderHarness();
  const { supplierId: _supplierId, idempotencyKey: _idempotencyKey, ...order } = h.input;
  const body = { sourceFileName: 'orders.xlsx', rows: [{ rowNo: 2, serviceCode: 'UPS_STANDARD', order }] };
  const valid = plainToInstance(CustomerImportOrdersDto, body);
  assert.equal((await validate(valid, { whitelist: true, forbidNonWhitelisted: true })).length, 0);
  const forbidden = plainToInstance(CustomerImportOrdersDto, { ...body, rows: [{ ...body.rows[0], customerId: 'other', order: { ...order, supplierId: 'private' } }] });
  assert.notEqual((await validate(forbidden, { whitelist: true, forbidNonWhitelisted: true })).length, 0);
});
test('idempotent order re-submit does not debit again; unsupported field/address, route and balance failures do not create', async () => {
  const h = orderHarness(); const first = await h.svc.createForCustomer('customer1', h.input); const second = await h.svc.createForCustomer('customer1', h.input); assert.equal(first.id, second.id); assert.equal(h.ledgers.length, 1); assert.equal(h.counts().quotes, 1);
  for (const patch of [{ recipientCountryCode: 'GB' }, { deliveryWith: 'ddp' }, { recipientAddress: 'X'.repeat(36) }]) { const bad = orderHarness(); await assert.rejects(bad.svc.createForAdmin('customer1', { ...bad.input, ...patch })); assert.equal(bad.saved(), undefined); assert.equal(bad.ledgers.length, 0); assert.equal(bad.counts().quotes, 0); }
  const low = orderHarness(); low.wallet.balance = new Prisma.Decimal(9); await assert.rejects(low.svc.createForAdmin('customer1', low.input), /余额不足/); assert.equal(low.ledgers.length, 0); assert.equal(low.saved(), undefined);
  const sandbox = orderHarness(); sandbox.resolved.supplier.environment = 'SANDBOX'; await assert.rejects(sandbox.svc.createForCustomer('customer1', sandbox.input), /无可用路由/); await sandbox.svc.createForAdmin('customer1', sandbox.input);
});
test('UPS country routes require exact configured profile, enabled service, unique route, EU destinations and fixed code 11', async () => {
  const order = upsOrder(); const supplier: any = { ...order.service.supplier, carrier: {}, services: [], countryRoutes: [{ id: 'route1', serviceId: 's1', carrierServiceType: '11', customsMode: 'NONE', fieldConfig: {}, countries: [{ countryCode: 'NL' }], service: { id: 's1', code: 'UPS_STANDARD', name: 'UPS Standard', enabled: true, supplierId: 'supplier1', currency: 'EUR', measurementMethod: 'PER_BOX', allowsMultiPiece: true, minPieces: 1 } }] };
  const config = new UpsOfficialConfig({} as any); (config as any).profiles = () => ({ UPS1: profile });
  const db: any = { country: { findFirst: async () => ({ code: 'NL' }) }, service: { findFirst: async ({ where }: any) => where.id === 's1' ? ({ id: 's1', code: 'UPS_STANDARD', supplierId: 'supplier1' }) : null }, supplier: { findFirst: async () => supplier } };
  const products = new ProductsService(db, {} as any, config);
  assert.equal((await products.resolveOrderRoute('supplier1', '荷兰', true)).route.carrierServiceType, '11');
  assert.equal((await products.resolvePublicServiceRoute('s1', '荷兰')).service.code, 'UPS_STANDARD');
  await assert.rejects(products.resolvePublicServiceRoute('missing', '荷兰'), /服务不存在/);
  supplier.countryRoutes[0].service.id = 'other'; await assert.rejects(products.resolvePublicServiceRoute('s1', '荷兰'), (error: any) => /UPS_STANDARD.*NL/.test(error.message) && !error.message.includes(supplier.name)); supplier.countryRoutes[0].service.id = 's1';
  assert.equal((await products.resolveOrderRoute('supplier1', '荷兰', true)).shipperCountryCode, 'NL');
  (config as any).profiles = () => ({ UPS1: { ...profile, shipper: { ...profile.shipper, countryCode: 'BE', postalCode: '1740', city: 'TERNAT', stateCode: '' } } });
  assert.equal((await products.resolveOrderRoute('supplier1', '荷兰', true)).shipperCountryCode, 'BE');
  supplier.countryRoutes[0].service.enabled = false; await assert.rejects(products.resolveOrderRoute('supplier1', '荷兰', true), /停用/); supplier.countryRoutes[0].service.enabled = true;
  supplier.countryRoutes.push(supplier.countryRoutes[0]); await assert.rejects(products.resolveOrderRoute('supplier1', '荷兰', true), /多个/); supplier.countryRoutes.pop();
  supplier.countryRoutes[0].carrierServiceType = '07'; await assert.rejects(products.resolveOrderRoute('supplier1', '荷兰', true), /Standard/); supplier.countryRoutes[0].carrierServiceType = '11';
  supplier.code = 'MISSING'; await assert.rejects(products.resolveOrderRoute('supplier1', '荷兰', true), /未就绪/);
});
test('durable queue claim prevents duplicate carrier creation, including redelivery after restart', async () => {
  const job: any = { status: 'PENDING', stage: 'QUEUED' }; let executed = 0;
  const db: any = { shipmentDispatchJob: { findUnique: async () => job, updateMany: async ({ where, data }: any) => { if (where.status !== job.status) return { count: 0 }; Object.assign(job, data); return { count: 1 }; }, update: async ({ data }: any) => Object.assign(job, data) } };
  const operations: any = { create: async (_id: string, stage: any) => { executed++; await stage('CREATING'); return { orderId: 'order1', labelCount: 1 }; } };
  const queue = new ShipmentDispatchQueueService({ get: () => undefined } as any, db, operations);
  await Promise.all([(queue as any).process('order1'), (queue as any).process('order1')]);
  const restarted = new ShipmentDispatchQueueService({ get: () => undefined } as any, db, operations); await (restarted as any).process('order1');
  assert.equal(executed, 1); assert.equal(job.status, 'COMPLETED');
});
test('Open API leaves long addresses for driver-specific splitting and downloads only owner box labels', async () => {
  let created: any; let owned = true;
  const labels = [{ id: 'label1', box: { boxNo: 'BOX1' }, trackingNumber: 'tracking1', content: Buffer.from('%PDF'), contentType: 'application/pdf', sourceContent: null }, { id: 'label2', box: { boxNo: 'BOX2' }, trackingNumber: 'tracking2', content: Buffer.from('%PDF'), contentType: 'application/pdf', sourceContent: null }];
  const db: any = { service: { findFirst: async () => ({ id: 'service1', supplierId: 'supplier1' }) }, openApiIdempotencyRecord: { findUnique: async () => null, create: async () => ({}) }, order: { findUniqueOrThrow: async () => ({ orderNo: 'ORD-1', clientReference: null }), findFirst: async ({ where }: any) => { assert.equal(where.customerId, 'customer1'); return owned ? { orderNo: 'ORD-1', carrierTrackingNumber: 'tracking1', shipmentStatus: 'GENERATED', labels, dispatchJob: null } : null; } }, $transaction: async () => {} };
  let createOptions: any; const orders: any = { createForCustomer: async (_c: string, input: any, options: any) => { created = input; createOptions = options; return { id: 'order1' }; }, dispatchSummary: () => ({ status: 'READY' }) };
  const open = new OpenApiShipmentsService(db, orders, { resolveDestinationCountry: async () => 'NL' } as any, { ensure: async (label: any) => label } as any);
  const customer: any = { customerId: 'customer1' };
  await open.create(customer, 'external-key', { shipment: { client_reference: 'ERP-TEST-001', service: 'UPS_STANDARD', parcel_count: 1, declaration_currency: 'EUR', to_address: { name: 'Recipient', city: 'Amsterdam', country: '荷兰', postcode: '1012JS', tel: '+31201234567', address_1: 'ABCDEFGHIJKLMNOPQRSTUVW', address_2: ' 12' }, parcels: [{ client_weight: 1, client_length: 20, client_width: 10, client_height: 10, declarations: [{ name_en: 'Phone case' }] }] } } as any);
  assert.equal(created.recipientAddress, 'ABCDEFGHIJKLMNOPQRSTUVW 12'); assert.equal(created.supplierId, 'supplier1'); assert.equal(createOptions.requestedServiceId, 'service1');
  const result = await open.label(customer, 'ORD-1'); assert.equal(result.shipment.labels[1].box_no, 'BOX2');
  await assert.rejects(open.labelFile(customer, 'ORD-1'), /多个面单/); assert.equal((await open.labelFile(customer, 'ORD-1', 'label2')).id, 'label2');
  owned = false; await assert.rejects(open.labelFile(customer, 'ORD-1', 'label1'), /无权访问/);
});

test('Open API saves the nonblank FedEx contact phone before accepting and queuing the shipment', async () => {
  for (const [mobile, expectedPhone] of [
    ['', '+31201234567'],
    ['  ', '+31201234567'],
    [' +31612345678 ', '+31612345678'],
  ]) {
    const h = orderHarness();
    h.resolved.supplier.driverCode = 'FEDEX_RELAY';
    h.resolved.route.fieldSchema = routeFieldSchema('FEDEX_RELAY', 'NONE', {});
    const open = new OpenApiShipmentsService(h.db, h.svc, { resolveDestinationCountry: async () => 'NL' } as any, {} as any);
    const request = plainToInstance(CreateOpenShipmentDto, { shipment: {
      client_reference: 'ERP-FEDEX-SAMPLE', service: 'FEDEX_SAMPLE', parcel_count: 1, declaration_currency: 'EUR',
      to_address: {
        name: 'Demo Recipient', city: 'Amsterdam', country: 'NL', postcode: '1012JS',
        tel: ' +31201234567 ', mobile, address_1: 'Dam 1',
      },
      parcels: [{ client_weight: 1, client_length: 20, client_width: 10, client_height: 10, declarations: [{ name_en: 'Sample' }] }],
    } });
    assert.equal((await validate(request, { whitelist: true, forbidNonWhitelisted: true })).length, 0);
    const accepted = await open.create({ customerId: 'customer1' } as any, 'fedex-contact', request);
    assert.equal(h.saved().recipientPhone, expectedPhone);
    assert.equal(h.saved().recipientAddressLine1, 'Dam 1');
    assert.equal(accepted.shipment.label_status, 'PENDING');
    assert.equal(accepted.shipment.dispatch.message, '订单已受理，正在等待面单生成');
    assert.equal(h.ledgers.length, 1);
    assert.equal(h.counts().enqueues, 1);

    request.shipment.to_address.tel = '';
    request.shipment.to_address.mobile = '  ';
    await assert.rejects(open.create({ customerId: 'customer1' } as any, 'missing-contact', request), /tel 或 mobile/);
    assert.equal(h.savedOrders.length, 1);
    assert.equal(h.ledgers.length, 1);
    assert.equal(h.counts().enqueues, 1);
  }
});

test('FedEx rejects missing recipient fields before quoting or starting an order transaction', async () => {
  const h = orderHarness();
  h.resolved.supplier.driverCode = 'FEDEX_RELAY';
  h.resolved.route.fieldSchema = routeFieldSchema('FEDEX_RELAY', 'NONE', {});
  await assert.rejects(
    h.svc.createForCustomer('customer1', { ...h.input, recipientAddress: 'Dam 1', recipientPhone: ' ' }),
    /收件人城市、地址和电话为 FedEx 打单必填字段/,
  );
  assert.deepEqual(h.counts(), { enqueues: 0, quotes: 0 });
  assert.equal(h.savedOrders.length, 0);
  assert.equal(h.ledgers.length, 0);
});

test('Open API request hash is saved inside the precharge transaction and rejects changed replays', async () => {
  const h = orderHarness(); let record: any; let inTransaction = false;
  h.db.openApiIdempotencyRecord = {
    findUnique: async () => record,
    create: async ({ data }: any) => { assert.equal(inTransaction, true); assert.equal(h.ledgers.length, 0); record = data; return data; },
  };
  const transaction = h.db.$transaction;
  h.db.$transaction = async (...args: any[]) => { inTransaction = true; try { return await transaction(...args); } finally { inTransaction = false; } };
  const options = { openRequest: { idempotencyKeyHash: 'keyhash', requestHash: 'bodyhash' } };
  const first = await h.svc.createForCustomer('customer1', h.input, options);
  assert.equal(record.orderId, first.id);
  assert.equal((await h.svc.createForCustomer('customer1', h.input, options)).id, first.id);
  await assert.rejects(h.svc.createForCustomer('customer1', { ...h.input, recipientName: 'Different' }, { openRequest: { ...options.openRequest, requestHash: 'different' } }), /Idempotency-Key/);
  assert.equal(h.ledgers.length, 1);
});

test('generic executor retains FedEx legacy create/cancel and blocks changed snapshots and unsupported drivers', async () => {
  let supplier: any = { id: 's1', code: 'FEDEX1', driverCode: 'FEDEX_RELAY', environment: 'SANDBOX' };
  let snapshot: any = null; const calls: string[] = [];
  const fedex: any = { create: async () => calls.push('fedex-create'), cancel: async () => calls.push('fedex-cancel') };
  const ups: any = { create: async () => calls.push('ups-create'), cancel: async () => calls.push('ups-cancel') };
  const operations = new ShipmentOperationsService({ order: { findUnique: async () => ({ service: { supplier }, supplierRouteSnapshot: snapshot }) } } as any, fedex, ups);
  await operations.create('legacy'); await operations.cancel('legacy');
  supplier = { ...supplier, code: 'UPS1', driverCode: 'UPS_OFFICIAL', environment: 'PRODUCTION' };
  snapshot = { driverCode: 'UPS_OFFICIAL', supplierId: 's1', supplierCode: 'UPS1', environment: 'PRODUCTION' };
  await operations.create('ups'); await operations.cancel('ups');
  supplier.environment = 'SANDBOX'; await assert.rejects(operations.create('ups'), /错环境/);
  supplier.driverCode = 'UNSUPPORTED'; snapshot = null; await assert.rejects(operations.create('new'), /尚不支持/);
  assert.deepEqual(calls, ['fedex-create', 'fedex-cancel', 'ups-create', 'ups-cancel']);
});
