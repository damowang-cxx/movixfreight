import assert from 'node:assert/strict';
import test from 'node:test';
import { CustomerOrdersController } from './customer-orders.controller';
import { OrdersService } from './orders.service';
import { ProductsService } from '../products/products.service';
import { customerQuoteView } from '../pricing/customer-quote';
import { PricingService } from '../pricing/pricing.service';
import { CustomerPortalController } from '../customers/customer-portal.controller';

test('客户报价只包含应收价格，不返回成本和利润配置', () => {
  const quote = customerQuoteView({ currency: 'EUR', countryCode: 'ES', calculatedChargeableWeightsKg: ['16.000'], total: '10.99', weightFreight: '7.20', costVersion: 'internal-cost', profitRule: { value: '16.5' } } as any);
  assert.deepEqual(quote, { currency: 'EUR', countryCode: 'ES', calculatedChargeableWeightsKg: ['16.000'], total: '10.99' });
});

test('客户报价失败时不暴露成本表诊断内容', async () => {
  const pricing = new PricingService({ service: { findFirst: async () => ({ id: 'service1' }) } } as any);
  (pricing as any).quote = async () => { throw new Error('成本表 private-cost-version 内部配置错误'); };
  await assert.rejects(pricing.quoteForCustomerUse('customer1', 'service1', 'ES', ['16']), (error: any) => error.message === '当前服务暂无法报价，请联系管理员核查' && !error.message.includes('private-'));
});

test('客户不能查询非生产服务的报价', async () => {
  const pricing = new PricingService({ service: { findFirst: async () => null } } as any);
  (pricing as any).quote = async () => { throw new Error('不应调用报价'); };
  await assert.rejects(pricing.quoteForCustomerUse('customer1', 'sandbox-service', 'ES', ['16']), /当前服务不可下单/);
});

test('客户线路不返回供应商连接、账号指纹或接口参数', async () => {
  const products = new ProductsService({} as any, {} as any, {} as any);
  (products as any).resolveCustomerOrderRoute = async () => ({
    destinationCountryCode: 'ES', accountFingerprint: 'private-fingerprint', shipperCountryCode: 'CN',
    supplier: { id: 'supplier1', code: 'private-code', name: 'private-name', driverCode: 'FEDEX_RELAY', environment: 'PRODUCTION', carrier: { code: 'FEDEX', name: 'FedEx', encryptedConfig: { token: 'secret' } } },
    route: { id: 'route1', code: 'private-route', routeType: 'PAN_EUROPE', carrierServiceType: 'private-service-type', fieldSchema: { addressLineLimit: 20, declarationRequired: ['englishName'], shipmentOptions: [], carrierRules: { serviceTypeLocked: 'private-service-type' } } },
    service: { id: 'service1', code: 'PUBLIC', name: 'FedEx 服务', currency: 'EUR', measurementMethod: 'PER_SHIPMENT', allowsMultiPiece: true, minPieces: 1 },
  });
  const route = await products.publicOrderRoute('supplier1', 'ES');
  assert.equal(JSON.stringify(route).includes('private-'), false);
  assert.deepEqual(route.supplier, { id: 'supplier1', carrier: { code: 'FEDEX', name: 'FedEx' } });
  assert.deepEqual(route.route.fieldSchema, { addressLineLimit: 20, declarationRequired: ['englishName'], shipmentOptions: [] });
});

test('客户订单列表和详情不返回成本快照或供应商调用日志', async () => {
  const selected: any[] = [];
  const order: any = {
    id: 'order1', orderNo: 'ORD-1', carrierTrackingNumber: null, currency: 'EUR', recipientCountryCode: 'ES',
    prechargedAmount: '10.99', finalReceivableAmount: null, estimatedChargeableKg: '16.000', supplierActualWeightKg: null, shipmentStatus: 'SUBMITTED', feeStatus: 'PRECHARGED', createdAt: new Date(),
    service: { code: 'PUBLIC', name: 'FedEx 服务', supplier: { code: 'private-supplier' } },
    labels: [{ id: 'label1', trackingNumber: 'TRACK-1', contentType: 'application/pdf', box: { boxNo: 'BOX-1', supplierSecret: 'private-box' }, createdAt: new Date(), content: 'private-label-content' }],
    boxes: [{ id: 'box1', boxNo: 'BOX-1', carrierTrackingNumber: 'TRACK-1', weightKg: '15.500', lengthCm: '20', widthCm: '15', heightCm: '10', supplierCost: 'private-box-cost', items: [{ id: 'item1', chineseName: '样品', englishName: 'Sample', material: null, originCountryCode: null, harmonizedCode: null, sku: null, itemWeightKg: '0.500', quantity: 1, unitDeclaredValue: '1.00', declaredValueCurrency: 'EUR', supplierData: 'private-item' }] }],
    dispatchJob: { status: 'PENDING', stage: 'QUEUED', publicMessage: '正在排队', errorMessage: 'private-connector-error', updatedAt: new Date() },
    supplierRouteSnapshot: { accountFingerprint: 'private-fingerprint' }, feeLines: [{ snapshot: { costVersion: 'private-cost' } }], connectorCalls: [{ requestPayload: { token: 'private-token' } }], supplierFinalCost: '7.20',
  };
  const prisma = { order: {
    findMany: async (query: any) => { selected.push(query.select); return [order]; },
    findFirst: async (query: any) => { assert.deepEqual(query.where, { id: 'order1', customerId: 'customer1' }); selected.push(query.select); return order; },
  } };
  const orders = new OrdersService(prisma as any, {} as any, {} as any, {} as any);
  for (const result of [await orders.listForCustomer('customer1'), await orders.getForCustomer('customer1', 'order1')]) {
    assert.equal(JSON.stringify(result).includes('private-'), false);
  }
  for (const selection of selected) for (const key of ['supplierRouteSnapshot', 'feeLines', 'connectorCalls', 'supplierFinalCost']) assert.equal(key in selection, false);
  const detail = await orders.getForCustomer('customer1', 'order1');
  assert.equal(detail.estimatedChargeableKg, '16.000');
  assert.equal(detail.supplierActualWeightKg, null);
  assert.equal(detail.boxes[0].items[0].itemWeightKg, '0.500');
  order.supplierActualWeightKg = '15.700';
  assert.equal((await orders.getForCustomer('customer1', 'order1')).supplierActualWeightKg, '15.700');
  order.service.supplier.driverCode = 'DPD_RELAY_UK';
  order.carrierTrackingNumber = 'AWB-1';
  order.labels[0].trackingNumber = 'FORWARD-1';
  order.boxes[0].carrierTrackingNumber = 'AWB-1';
  assert.equal((await orders.listForCustomer('customer1'))[0].carrierTrackingNumber, 'FORWARD-1');
  const dpdDetail = await orders.getForCustomer('customer1', 'order1');
  assert.equal(dpdDetail.carrierTrackingNumber, 'FORWARD-1');
  assert.equal(dpdDetail.boxes[0].carrierTrackingNumber, 'FORWARD-1');
});

test('客户创建订单响应不返回 ORM 内部字段', async () => {
  const controller = new CustomerOrdersController({ createForCustomer: async () => ({ id: 'order1', orderNo: 'ORD-1', estimatedChargeableKg: '16.000', currency: 'EUR', prechargedAmount: '10.99', shipmentStatus: 'SUBMITTED', feeStatus: 'PRECHARGED', supplierRouteSnapshot: { accountFingerprint: 'private-fingerprint' } }) } as any, {} as any, {} as any);
  const result = await controller.create({ sub: 'customer1' } as any, {} as any);
  assert.equal(JSON.stringify(result).includes('private-'), false);
  assert.equal(result.orderNo, 'ORD-1');
});

test('客户申报字段接口不返回供应商驱动配置', async () => {
  const controller = new CustomerPortalController({} as any, {} as any, {} as any, { declarationFields: async () => ({ fields: [{ code: 'originCountryCode', required: false }], driverRequired: { FEDEX_RELAY: ['private-driver-rule'] } }) } as any, {} as any);
  assert.deepEqual(await controller.declarationFields(), { fields: [{ code: 'originCountryCode', required: false }] });
});

test('客户批量导入不返回内部异常原文', async () => {
  const prisma = {
    customer: { findUnique: async () => ({ status: 'NORMAL', wallets: [] }) },
    order: { findFirst: async () => null },
    service: { findUnique: async () => ({ id: 'service1' }) },
  };
  const products = { resolvePublicServiceRoute: async () => { throw new Error('PRIVATE_CONNECTION_TOKEN'); } };
  const orders = new OrdersService(prisma as any, {} as any, {} as any, {} as any, products as any);
  const rows = [{ rowNo: 2, serviceCode: 'SERVICE', order: { recipientCountryCode: 'ES' } }] as any;
  const preview = await orders.previewImportForCustomer('customer1', 'orders.xlsx', rows);
  const commit = await orders.importForCustomer('customer1', 'orders.xlsx', rows);
  for (const result of [...preview, ...commit]) assert.equal(JSON.stringify(result).includes('PRIVATE_CONNECTION_TOKEN'), false);
});
