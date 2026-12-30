import { Body, Controller, Get, Param, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { AdminRole, Currency } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsEnum, IsInt, IsObject, IsOptional, IsString, Matches, MaxLength, Min, ValidateNested } from 'class-validator';
import { CurrentUser, RequireAdminRoles } from '../auth/decorators';
import type { AuthPrincipal } from '../auth/auth.types';
import { BillingService } from './billing.service';

class SupplierBillRowDto {
  @IsInt() @Min(1) lineNo!: number;
  @IsOptional() @IsString() trackingNumber?: string;
  @IsOptional() @Matches(/^\d+(\.\d{1,3})?$/) supplierActualWeightKg?: string;
  @IsOptional() @Matches(/^\d+(\.\d{1,3})?$/) finalChargeableWeightKg?: string;
  @IsOptional() @Matches(/^\d+(\.\d{1,2})?$/) supplierFinalCost?: string;
  @IsOptional() @IsEnum(Currency) currency?: Currency;
  @IsObject() rawData!: Record<string, unknown>;
}

class CreateSupplierBillImportDto {
  @IsString() supplierId!: string;
  @IsOptional() @IsString() channelId?: string;
  @IsString() originalFilename!: string;
  @IsEnum(Currency) currency!: Currency;
  @IsOptional() @IsDateString() billingPeriodFrom?: string;
  @IsOptional() @IsDateString() billingPeriodTo?: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => SupplierBillRowDto) rows!: SupplierBillRowDto[];
}

class UploadFedExInvoiceDto {
  @IsString() supplierId!: string;
  @IsOptional() @IsString() channelId?: string;
}

class ConfirmReconciliationDto {
  @IsOptional() @Matches(/^\d+(\.\d{1,2})?$/) expectedCalculatedAmount?: string;
  @IsOptional() @IsBoolean() acknowledgeBaseCostAnomaly?: boolean;
  @Matches(/^\d+(\.\d{1,2})?$/) finalReceivableAmount!: string;
  @IsOptional() @IsString() confirmationNote?: string;
}
class ReopenReconciliationDto {
  @IsString() @Matches(/\S/) @MaxLength(1000) reason!: string;
  @IsDateString() expectedConfirmedAt!: string;
}
class RecalculationBoxDto { @IsString() boxId!: string; @Matches(/^\d+(\.\d{1,3})?$/) finalChargeableWeightKg!: string; }
class RecalculateReconciliationDto { @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => RecalculationBoxDto) boxes?: RecalculationBoxDto[]; }
class ConfirmCancellationRefundDto { @IsBoolean() approved!: boolean; @IsOptional() @IsString() confirmationNote?: string; }
class CustomerBillExportDto {
  @IsOptional() @IsString() customerId?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) startDate?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) endDate?: string;
  @IsOptional() @IsEnum(['ORDER', 'CONFIRMED']) dateField?: 'ORDER' | 'CONFIRMED';
  @IsOptional() @IsEnum(['Asia/Shanghai', 'Europe/Amsterdam']) timeZone?: 'Asia/Shanghai' | 'Europe/Amsterdam';
}

class WeeklyPrechargeExportDto {
  @IsString() @Matches(/\S/) customerId!: string;
  @IsEnum(Currency) currency!: Currency;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) startDate?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) endDate?: string;
}

@RequireAdminRoles(AdminRole.SUPER_ADMIN, AdminRole.FINANCE)
@Controller('admin/v1/billing')
export class BillingAdminController {
  constructor(private readonly billing: BillingService) {}

  @Get('customer-bills/export')
  async exportCustomerBill(@Query() filter: CustomerBillExportDto, @Res() response: Response) {
    const file = await this.billing.exportCustomerBill(filter);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', `attachment; filename="customer-bill.xlsx"; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
    response.setHeader('Cache-Control', 'no-store');
    response.send(file.content);
  }

  @Get('weekly-precharges/export')
  async exportWeeklyPrecharge(@Query() filter: WeeklyPrechargeExportDto, @Res() response: Response) {
    const file = await this.billing.exportWeeklyPrecharge(filter);
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', `attachment; filename="weekly-precharge.xlsx"; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
    response.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    response.setHeader('Cache-Control', 'no-store');
    response.send(file.content);
  }

  @Get('supplier-connections')
  listSupplierConnections() { return this.billing.listSupplierConnections(); }

  @Get('imports')
  listImports() { return this.billing.listImports(); }

  @Get('imports/:batchId')
  getImport(@Param('batchId') batchId: string) { return this.billing.getImport(batchId); }

  @Post('imports')
  createImport(@Body() input: CreateSupplierBillImportDto, @CurrentUser() operator: AuthPrincipal) {
    return this.billing.createImport(input, operator.sub);
  }

  @Post('imports/fedex')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  uploadFedExInvoice(@Body() input: UploadFedExInvoiceDto, @UploadedFile() file: { originalname: string; buffer: Buffer } | undefined, @CurrentUser() operator: AuthPrincipal) {
    return this.billing.uploadFedExInvoice(input, file, operator.sub);
  }

  /** Copies matched carrier actuals to orders and creates finance-review cases. No wallet ledger is written. */
  @Post('imports/:batchId/apply')
  applyImport(@Param('batchId') batchId: string, @CurrentUser() operator: AuthPrincipal) {
    return this.billing.applyImport(batchId, operator.sub);
  }

  @Get('reconciliations')
  listReconciliations() { return this.billing.listReconciliations(); }

  @Get('reconciliation-orders')
  listReconciliationOrders() { return this.billing.listReconciliationOrders(); }

  @Get('reconciliation-orders/:orderId')
  getReconciliationOrder(@Param('orderId') orderId: string) { return this.billing.getReconciliationOrder(orderId); }

  @Post('reconciliation-orders/:orderId/recalculate')
  recalculateBeforeInvoice(@Param('orderId') orderId: string, @CurrentUser() operator: AuthPrincipal) {
    return this.billing.recalculateBeforeInvoice(orderId, operator.sub);
  }

  @Get('cancellation-refunds')
  /** 兼容新规则上线前已经产生的待退款记录；新取消订单直接在取消事务中退款。 */
  listCancellationRefunds() { return this.billing.listCancellationRefunds(); }

  @Post('cancellation-refunds/:caseId/confirm')
  confirmCancellationRefund(@Param('caseId') caseId: string, @Body() input: ConfirmCancellationRefundDto, @CurrentUser() operator: AuthPrincipal) {
    return this.billing.confirmCancellationRefund(caseId, input, operator.sub);
  }

  @Post('reconciliations/:reconciliationId/recalculate')
  recalculate(@Param('reconciliationId') reconciliationId: string, @Body() input: RecalculateReconciliationDto, @CurrentUser() operator: AuthPrincipal) {
    return this.billing.recalculate(reconciliationId, input, operator.sub);
  }

  @Post('reconciliations/:reconciliationId/confirm')
  confirmReconciliation(@Param('reconciliationId') reconciliationId: string, @Body() input: ConfirmReconciliationDto, @CurrentUser() operator: AuthPrincipal) {
    return this.billing.confirmReconciliation(reconciliationId, input, operator.sub);
  }

  @Post('reconciliations/:reconciliationId/reopen')
  reopenReconciliation(@Param('reconciliationId') reconciliationId: string, @Body() input: ReopenReconciliationDto, @CurrentUser() operator: AuthPrincipal) {
    return this.billing.reopenReconciliation(reconciliationId, input, operator.sub);
  }
}
