import assert from 'node:assert/strict';
import test from 'node:test';
import { ForbiddenException } from '@nestjs/common';
import { ADMIN_ROLES_KEY, AUDIENCE_KEY, IS_PUBLIC_KEY } from './decorators';
import { JwtAuthGuard } from './jwt-auth.guard';

function guardFor(audience: 'admin' | 'customer', roles: string[], principal: { audience: 'admin' | 'customer'; roles: string[] }) {
  const reflector = { getAllAndOverride: (key: string) => key === IS_PUBLIC_KEY ? false : key === AUDIENCE_KEY ? audience : key === ADMIN_ROLES_KEY ? roles : undefined };
  const jwt = { verify: () => ({ sub: 'user1', ...principal }) };
  const request = { headers: { authorization: 'Bearer test-token' } };
  const context = { getHandler: () => null, getClass: () => null, switchToHttp: () => ({ getRequest: () => request }) };
  return () => new JwtAuthGuard(reflector as any, jwt as any).canActivate(context as any);
}

test('客户令牌即使带有伪造角色也不能访问管理员接口', () => {
  assert.throws(guardFor('admin', ['SUPER_ADMIN'], { audience: 'customer', roles: ['SUPER_ADMIN'] }), ForbiddenException);
});

test('管理员令牌不能作为客户身份读取客户接口', () => {
  assert.throws(guardFor('customer', [], { audience: 'admin', roles: ['SUPER_ADMIN'] }), ForbiddenException);
});
