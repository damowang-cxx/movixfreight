import { applyDecorators, BadRequestException } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, Matches, MaxLength } from 'class-validator';

export function ClientReference() {
  return applyDecorators(
    Transform(({ value }) => typeof value === 'string' ? value.trim() : value),
    IsString({ message: '请填写客户参考号' }),
    Matches(/\S/, { message: '请填写客户参考号' }),
    MaxLength(100, { message: '客户参考号不能超过 100 个字符' }),
  );
}

export function normalizeClientReference(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new BadRequestException('请填写客户参考号');
  const reference = value.trim();
  if (reference.length > 100) throw new BadRequestException('客户参考号不能超过 100 个字符');
  return reference;
}
