import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { OpenShipmentDto } from '../open-api/dto/create-open-shipment.dto';
import { CreateOrderDto, CustomerImportOrdersDto } from './customer-orders.controller';
import { CreateAdminOrderDto, ImportOrderPayloadDto } from './orders-admin.controller';
import { OrdersService } from './orders.service';
import { normalizeClientReference } from './client-reference';

test('各下单入口必填客户参考号，拒绝空格、非字符串与超长值，统一去除首尾空格', async () => {
  for (const Class of [OpenShipmentDto, CreateOrderDto, CreateAdminOrderDto, ImportOrderPayloadDto]) {
    const key = Class === OpenShipmentDto ? 'client_reference' : 'clientReference';
    for (const value of [undefined, null, '', ' \t\n ', 123, 'A'.repeat(101)]) {
      const errors = await validate(plainToInstance(Class as any, { [key]: value }));
      assert.ok(errors.some(error => error.property === key), `${Class.name}: ${JSON.stringify(value)}`);
    }
    const dto: any = plainToInstance(Class as any, { [key]: ' ERP-001 ' });
    assert.equal(dto[key], 'ERP-001');
    assert.ok(!(await validate(dto)).some(error => error.property === key));
  }
  const imported = plainToInstance(CustomerImportOrdersDto, { sourceFileName: 'orders.xlsx', rows: [{ rowNo: 2, serviceCode: 'S', order: {} }] });
  assert.match(JSON.stringify(await validate(imported)), /clientReference/);
  assert.equal(normalizeClientReference(' ERP-001 '), 'ERP-001');
});

test('服务层缺少客户参考号时不报价或扣款，已有历史订单幂等重试不要求回填', async () => {
  let quoteCalls = 0; let writes = 0;
  const orders = new OrdersService({ order: { findUnique: async () => null }, $transaction: async () => { writes++; } } as any,
    { quote: async () => { quoteCalls++; } } as any, {} as any, {} as any, {} as any);
  for (const clientReference of [undefined, '', '   ', 'A'.repeat(101)]) {
    await assert.rejects(orders.createForCustomer('customer', { idempotencyKey: 'new', boxes: [{}], clientReference } as any), /客户参考号/);
    await assert.rejects(orders.quoteForCustomer('customer', { boxes: [], clientReference } as any), /客户参考号/);
  }
  assert.equal(quoteCalls, 0); assert.equal(writes, 0);
  const legacy = { id: 'legacy', customerId: 'customer', clientReference: null };
  const legacyService = new OrdersService({ order: { findUnique: async () => legacy } } as any, {} as any, {} as any, {} as any, {} as any);
  assert.equal(await legacyService.createForCustomer('customer', { idempotencyKey: 'old', boxes: [{}] } as any), legacy);
});
