import assert from 'node:assert/strict';
import test from 'node:test';
import { HttpException } from '@nestjs/common';
import { OpenApiExceptionFilter } from './open-api-exception.filter';

test('Open API hides internal server exception details from customers', () => {
  let status = 0;
  let body: any;
  const response = {
    status(value: number) { status = value; return this; },
    json(value: unknown) { body = value; return this; },
  };
  const host = { switchToHttp: () => ({ getResponse: () => response }) };
  new OpenApiExceptionFilter().catch(new HttpException({ message: 'PRIVATE_SUPPLIER_TOKEN', code: 'PRIVATE_CODE' }, 500), host as any);
  assert.equal(status, 500);
  assert.equal(body.info.code, 'OPEN_API_ERROR');
  assert.equal(JSON.stringify(body).includes('PRIVATE_'), false);
});
