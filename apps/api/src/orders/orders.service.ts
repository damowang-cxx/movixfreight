import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { CustomerStatus, FeeStatus, MeasurementMethod, Prisma, ShipmentDispatchJobStatus, ShipmentStatus, WalletLedgerType } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { PrismaService } from '../database/prisma.service';
import { PricingService } from '../pricing/pricing.service';
import { BalanceAlertsService } from '../balance-alerts/balance-alerts.service';
import { SettingsService } from '../settings/settings.service';
import { normalizeRecipientAddress } from './recipient-address';
import { ShipmentDispatchQueueService } from '../open-api/shipment-dispatch-queue.service';
import { supportsAutomaticShipment, getConnectorDriver } from '../connectors/connector-drivers.registry';
import { assertFedExRecipient } from '../connectors/fedex-relay.mapper';
import { assertUpsInput } from '../connectors/ups-official.mapper';
import { UpsLabelService } from './ups-label.service';
import { ProductsService } from '../products/products.service';
import { TrackingService } from '../tracking/tracking.service';
import { normalizeClientReference } from './client-reference';
import { NEXTSLS_DPD_DRIVER } from '../connectors/nextsls-dpd-routing';
import { connectorLogCutoff } from '../connectors/connector-audit.service';
import { canPauseDispatch, DISPATCH_PAUSE_MESSAGE, DISPATCH_PAUSE_REASON, isDispatchPaused } from './shipment-dispatch-pause';
import { adminLiveOrderSelect, orderLiveSnapshot } from './orders-live';

export type ItemInput = { chineseName?: string; englishName?: string; material?: string; originCountryCode?: string; harmonizedCode?: string; quantity?: number; unitDeclaredValue?: string; declaredValueCurrency?: 'EUR' | 'GBP'; sku?: string; itemWeightKg?: string; itemLengthCm?: string; itemWidthCm?: string; itemHeightCm?: string };
export type BoxInput = { boxNo?: string; reference?: string; estimatedChargeableKg?: string; weightKg: string; lengthCm: string; widthCm: string; heightCm: string; items: ItemInput[] };
export type CreateOrderInput = { idempotencyKey: string; supplierId: string; recipientName: string; recipientCompany?: string; recipientPhone?: string; recipientCountryCode: string; recipientPostcode: string; recipientCity: string; recipientState?: string; recipientAddress?: string; recipientAddressLine1?: string; recipientAddressLine2?: string; recipientAddressLine3?: string; recipientResidential?: boolean; estimatedChargeableKg: string; boxes: BoxInput[]; clientReference?: string; taxWith?: number; taxNumber?: string; deliveryWith?: string; exportWith?: number; importWith?: number; shipmentAttrs?: string[]; fromAddress?: Record<string, unknown>; toAddress?: Record<string, unknown> };
export type ImportOrderRow = { rowNo: number; customerId: string; order: Omit<CreateOrderInput, 'idempotencyKey'> };
export type CustomerImportOrderRow = { rowNo: number; serviceCode: string; order: Omit<CreateOrderInput, 'idempotencyKey' | 'supplierId'> };

const customerImportError = (error: unknown, fallback: string) =>
  error instanceof HttpException && error.getStatus() < 500 ? error.message : fallback;

@Injectable()
export class OrdersService {
  constructor(private readonly prisma: PrismaService, private readonly pricing: PricingService, private readonly balanceAlerts: BalanceAlertsService, private readonly settings: SettingsService, private readonly products: ProductsService, private readonly dispatchQueue?: ShipmentDispatchQueueService, private readonly upsLabels?: UpsLabelService, private readonly tracking?: TrackingService) {}

  private displayTrackingNumber(order: { carrierTrackingNumber: string | null; labels?: Array<{ trackingNumber: string | null }>; service?: { supplier?: { driverCode: string } } }) {
    return order.service?.supplier?.driverCode === 'DPD_RELAY_UK'
      ? order.labels?.find(label => label.trackingNumber)?.trackingNumber ?? order.carrierTrackingNumber
      : order.carrierTrackingNumber;
  }

  async createForCustomer(customerId: string, input: CreateOrderInput, options: { allowSandbox?: boolean; requestedServiceId?: string; openRequest?: { idempotencyKeyHash: string; requestHash: string } } = {}) {
    if (!input.boxes.length) throw new BadRequestException('至少需要一个箱号');
    const existing = await this.prisma.order.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (existing) {
      if (existing.customerId !== customerId) throw new ConflictException('幂等键已被其他客户使用');
      if (options.openRequest) await this.assertOpenReplay(customerId, existing.id, options.openRequest);
      return existing;
    }
    const clientReference = normalizeClientReference(input.clientReference);
    const orderNo = this.number('ORD');
    const normalizedInput = { ...input, clientReference, recipientCountryCode: await this.pricing.resolveDestinationCountry(input.recipientCountryCode), recipientState: input.recipientState?.trim() || undefined, boxes: this.normalizeBoxNumbers(input.boxes, orderNo) };
    this.assertBoxEstimates(normalizedInput);
    const resolved = options.requestedServiceId
      ? await this.products.resolvePublicServiceRoute(options.requestedServiceId, normalizedInput.recipientCountryCode)
      : options.allowSandbox ? await this.products.resolveOrderRoute(input.supplierId, normalizedInput.recipientCountryCode, true) : await this.products.resolveCustomerOrderRoute(input.supplierId, normalizedInput.recipientCountryCode);
    const recipientAddress = normalizeRecipientAddress(input.recipientAddress === undefined ? [input.recipientAddressLine1, input.recipientAddressLine2, input.recipientAddressLine3] : [input.recipientAddress], resolved.supplier.driverCode);
    if (resolved.supplier.driverCode === 'FEDEX_RELAY') {
      assertFedExRecipient({ ...normalizedInput, recipientAddressLine1: recipientAddress.line1 });
    }
    if (resolved.supplier.driverCode === 'UPS_OFFICIAL') assertUpsInput(normalizedInput);
    if (resolved.supplier.driverCode === 'DPD_RELAY_UK') this.assertDpdInput(normalizedInput);
    const service = resolved.service;
    this.assertRouteOptions(normalizedInput, resolved.route.fieldSchema);
    await this.assertShipmentInput(normalizedInput, resolved.route.fieldSchema);
    if (!service.allowsMultiPiece && normalizedInput.boxes.length !== 1) throw new BadRequestException('该服务仅支持一票一件');
    if (normalizedInput.boxes.length < service.minPieces) throw new BadRequestException('订单箱数低于服务最小件数');
    const quoteWeights = service.measurementMethod === MeasurementMethod.PER_SHIPMENT ? [normalizedInput.estimatedChargeableKg] : normalizedInput.boxes.map((box) => box.estimatedChargeableKg ?? box.weightKg);
    const quote = options.allowSandbox
      ? await this.pricing.quote(customerId, service.id, normalizedInput.recipientCountryCode, quoteWeights, normalizedInput.recipientPostcode, normalizedInput.boxes)
      : await this.pricing.quoteForCustomerUse(customerId, service.id, normalizedInput.recipientCountryCode, quoteWeights, normalizedInput.recipientPostcode, normalizedInput.boxes);
    const precharge = new Prisma.Decimal(quote.total);
    const order = await this.prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findUnique({ where: { id: customerId }, include: { wallets: true } });
      if (!customer) throw new NotFoundException('客户不存在');
      if (customer.status === CustomerStatus.FROZEN || customer.status === CustomerStatus.REJECTED || customer.status === CustomerStatus.PENDING_REVIEW || customer.status === CustomerStatus.PENDING_RECHARGE_VERIFICATION) throw new ForbiddenException('当前客户状态不可下单');
      const wallet = customer.wallets.find((item) => item.currency === quote.currency);
      if (!wallet || wallet.balance.lessThan(precharge) || wallet.balance.lessThan(0)) throw new ForbiddenException(`${quote.currency} 余额不足，无法创建订单`);
      const dispatchJob = supportsAutomaticShipment(resolved.supplier.driverCode)
        ? { create: { status: ShipmentDispatchJobStatus.PENDING, stage: 'QUEUED', reasonCode: 'QUEUED', publicMessage: '订单已受理，正在等待面单生成' } }
        : { create: { status: ShipmentDispatchJobStatus.BLOCKED, stage: 'UNSUPPORTED', reasonCode: 'DRIVER_NOT_SUPPORTED', publicMessage: '当前供应商连接暂不支持自动生成面单' } };
      const routeSnapshot = { driverCode: resolved.supplier.driverCode, environment: resolved.supplier.environment, accountFingerprint: resolved.accountFingerprint ?? null, shipperCountryCode: resolved.shipperCountryCode ?? null, packageOrder: normalizedInput.boxes.map(box => box.boxNo), boxEstimatedChargeableKg: normalizedInput.boxes.map(box => ({ boxNo: box.boxNo, estimatedChargeableKg: box.estimatedChargeableKg ?? null })), routeId: resolved.route.id, routeCode: resolved.route.code, routeName: resolved.route.name, routeType: resolved.route.routeType, supplierId: resolved.supplier.id, supplierCode: resolved.supplier.code, supplierName: resolved.supplier.name, carrierServiceType: resolved.supplier.driverCode === NEXTSLS_DPD_DRIVER ? quote.carrierServiceCode : resolved.route.carrierServiceType, postcodeRuleVersion: quote.postcodeRuleVersion, postcodeMatchedRule: quote.postcodeMatchedRule, fieldSchema: resolved.route.fieldSchema, internalServiceId: service.id, internalServiceCode: service.code };
      if (resolved.supplier.driverCode === NEXTSLS_DPD_DRIVER) Object.assign(routeSnapshot, { supplierReference: orderNo, supplierBoxReferences: normalizedInput.boxes.map((box, index) => ({ boxNo: box.boxNo, reference: `P${String(index + 1).padStart(4, '0')}` })) });
      const order = await tx.order.create({ data: { orderNo, idempotencyKey: normalizedInput.idempotencyKey, customerId, serviceId: service.id, supplierRouteId: resolved.route.id, supplierRouteSnapshot: routeSnapshot as Prisma.InputJsonValue, shipmentStatus: ShipmentStatus.SUBMITTED, feeStatus: FeeStatus.PRECHARGED, currency: quote.currency, estimatedChargeableKg: normalizedInput.estimatedChargeableKg, prechargedAmount: precharge, recipientName: normalizedInput.recipientName, recipientCompany: normalizedInput.recipientCompany, recipientPhone: normalizedInput.recipientPhone, recipientCountryCode: normalizedInput.recipientCountryCode, recipientPostcode: normalizedInput.recipientPostcode, recipientCity: normalizedInput.recipientCity, recipientState: normalizedInput.recipientState ?? null, recipientAddressRaw: recipientAddress.raw, recipientAddressLine1: recipientAddress.line1, recipientAddressLine2: recipientAddress.line2, recipientAddressLine3: recipientAddress.line3, recipientResidential: normalizedInput.recipientResidential ?? false, clientReference: normalizedInput.clientReference?.trim() || null, taxWith: normalizedInput.taxWith ?? 0, taxNumber: normalizedInput.taxNumber?.trim() || null, deliveryWith: normalizedInput.deliveryWith ?? '', exportWith: normalizedInput.exportWith ?? 0, importWith: normalizedInput.importWith ?? 0, shipmentAttrs: (normalizedInput.shipmentAttrs ?? []) as Prisma.InputJsonValue, fromAddress: normalizedInput.fromAddress as Prisma.InputJsonValue | undefined, toAddress: normalizedInput.toAddress as Prisma.InputJsonValue | undefined, boxes: { create: normalizedInput.boxes.map(({ estimatedChargeableKg: _estimatedChargeableKg, ...box }) => ({ ...box, items: { create: box.items.map((item) => this.normalizeItem(item)) } })) }, dispatchJob, feeLines: { create: [
        { feeType: 'SURCHARGE_RULES', amount: '0', currency: quote.currency, snapshot: JSON.parse(JSON.stringify(quote.surchargeSnapshot)) },
        ...quote.surchargeItems.map(item => ({ feeType: `SURCHARGE_${item.code}`, amount: item.price, currency: quote.currency, snapshot: JSON.parse(JSON.stringify(item)) })),
        { feeType: 'SUPPLIER_WEIGHT_FREIGHT', amount: quote.weightFreight, currency: quote.currency, snapshot: { costVersion: quote.costVersion, carrierServiceCode: quote.carrierServiceCode, priceColumn: quote.priceColumn, estimatedChargeableKg: normalizedInput.estimatedChargeableKg, unroundedChargeableWeightsKg: quote.unroundedChargeableWeightsKg, weightRoundingStepKg: quote.weightRoundingStepKg, calculatedChargeableWeightsKg: quote.calculatedChargeableWeightsKg, billingMethod: quote.billingMethod } },
        { feeType: 'SUPPLIER_MINIMUM_BOX_ADJUSTMENT', amount: quote.minimumPerBoxAdjustment, currency: quote.currency, snapshot: { costVersion: quote.costVersion, priceColumn: quote.priceColumn } },
        { feeType: 'SUPPLIER_MINIMUM_SHIPMENT_ADJUSTMENT', amount: quote.minimumPerShipmentAdjustment, currency: quote.currency, snapshot: { costVersion: quote.costVersion, priceColumn: quote.priceColumn } },
        { feeType: 'SUPPLIER_REGISTRATION_FEE', amount: quote.registrationFee, currency: quote.currency, snapshot: { costVersion: quote.costVersion, priceColumn: quote.priceColumn } },
        { feeType: 'SUPPLIER_OPERATION_FEE', amount: quote.operationFee, currency: quote.currency, snapshot: { costVersion: quote.costVersion, priceColumn: quote.priceColumn } },
        { feeType: 'SERVICE_PROFIT', amount: quote.serviceProfit, currency: quote.currency, snapshot: { profitVersion: quote.profitVersion, profitVersionId: quote.profitVersionId, scope: quote.profitScope, scopeTargetId: quote.profitScopeTargetId, rule: quote.profitRule } },
        { feeType: 'FUEL', amount: quote.fuelFee, currency: quote.currency, snapshot: { percent: quote.fuelSurcharge?.percent ?? '0' } }, { feeType: 'REMOTE', amount: quote.remoteFee, currency: quote.currency, snapshot: {} }, { feeType: 'OVERWEIGHT', amount: quote.overweightFee, currency: quote.currency, snapshot: {} },
      ] } } });
      if (options.openRequest) await tx.openApiIdempotencyRecord.create({ data: { customerId, ...options.openRequest, orderId: order.id } });
      const after = wallet.balance.minus(precharge);
      await tx.customerWallet.update({ where: { id: wallet.id }, data: { balance: after, version: { increment: 1 } } });
      await tx.walletLedger.create({ data: { ledgerNo: this.number('LED'), walletId: wallet.id, type: WalletLedgerType.SHIPPING_PRECHARGE, amount: precharge.negated(), balanceBefore: wallet.balance, balanceAfter: after, relatedOrderId: order.id, reason: `订单 ${order.orderNo} 预扣` } });
      await this.balanceAlerts.evaluateInTransaction(tx, { customerId: customer.id, customerNo: customer.customerNo, username: customer.username, walletId: wallet.id, currency: wallet.currency, balance: after });
      return order;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }).catch(async error => {
      // Re-read after a concurrent unique/serializable conflict; never repeat a debit.
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(error.code)) {
        const recovered = await this.prisma.order.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
        if (recovered?.customerId === customerId) {
          if (options.openRequest) await this.assertOpenReplay(customerId, recovered.id, options.openRequest);
          return recovered;
        }
      }
      throw error;
    });
    if (supportsAutomaticShipment(resolved.supplier.driverCode)) await this.dispatchQueue?.enqueue(order.id).catch(() => undefined);
    return order;
  }

  private async assertOpenReplay(customerId: string, orderId: string, request: { idempotencyKeyHash: string; requestHash: string }) {
    const record = await this.prisma.openApiIdempotencyRecord.findUnique({ where: { customerId_idempotencyKeyHash: { customerId, idempotencyKeyHash: request.idempotencyKeyHash } } });
    if (!record || record.orderId !== orderId || record.requestHash !== request.requestHash) throw new ConflictException('同一 Idempotency-Key 对应的请求内容不一致或历史幂等记录不完整，请管理员核查');
  }

  async listForCustomer(customerId: string) {
    const orders = await this.prisma.order.findMany({ where: { customerId }, select: { id: true, orderNo: true, clientReference: true, carrierTrackingNumber: true, currency: true, recipientCountryCode: true, prechargedAmount: true, finalReceivableAmount: true, estimatedChargeableKg: true, shipmentStatus: true, feeStatus: true, createdAt: true, service: { select: { code: true, name: true, supplier: { select: { driverCode: true } } } }, labels: { select: { id: true, trackingNumber: true, contentType: true, box: { select: { boxNo: true } }, createdAt: true } }, dispatchJob: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    const summaries = await this.tracking?.listSummaries(orders.map(order => order.id), false);
    return orders.map((order) => ({
      id: order.id, orderNo: order.orderNo, clientReference: order.clientReference, carrierTrackingNumber: this.displayTrackingNumber(order),
      currency: order.currency, recipientCountryCode: order.recipientCountryCode,
      prechargedAmount: order.prechargedAmount, finalReceivableAmount: order.finalReceivableAmount,
      estimatedChargeableKg: order.estimatedChargeableKg, shipmentStatus: order.shipmentStatus,
      feeStatus: order.feeStatus, createdAt: order.createdAt,
      service: { code: order.service.code, name: order.service.name },
      labels: order.labels.map((label) => ({ id: label.id, trackingNumber: label.trackingNumber, contentType: label.contentType, box: label.box ? { boxNo: label.box.boxNo } : null, createdAt: label.createdAt })),
      dispatch: this.dispatchSummary(order, false),
      tracking: summaries?.get(order.id) ?? { status: 'PENDING', syncStatus: 'PENDING', lastSyncedAt: null },
    }));
  }
  createForAdmin(customerId: string, input: CreateOrderInput) { return this.createForCustomer(customerId, input, { allowSandbox: true }); }
  async quoteForCustomer(customerId: string, input: CreateOrderInput, allowSandbox = false, requestedServiceId?: string) {
    const normalized = { ...input, clientReference: normalizeClientReference(input.clientReference), recipientCountryCode: await this.pricing.resolveDestinationCountry(input.recipientCountryCode), boxes: this.normalizeBoxNumbers(input.boxes, 'QUOTE') };
    this.assertBoxEstimates(normalized);
    const resolved = requestedServiceId
      ? await this.products.resolvePublicServiceRoute(requestedServiceId, normalized.recipientCountryCode)
      : allowSandbox ? await this.products.resolveOrderRoute(input.supplierId, normalized.recipientCountryCode, true) : await this.products.resolveCustomerOrderRoute(input.supplierId, normalized.recipientCountryCode);
    normalizeRecipientAddress(input.recipientAddress === undefined ? [input.recipientAddressLine1, input.recipientAddressLine2, input.recipientAddressLine3] : [input.recipientAddress], resolved.supplier.driverCode);
    if (resolved.supplier.driverCode === 'DPD_RELAY_UK') this.assertDpdInput(normalized);
    this.assertRouteOptions(normalized, resolved.route.fieldSchema);
    await this.assertShipmentInput(normalized, resolved.route.fieldSchema);
    if (resolved.supplier.driverCode === 'UPS_OFFICIAL') assertUpsInput(normalized);
    if (!resolved.service.allowsMultiPiece && input.boxes.length !== 1) throw new BadRequestException('该服务仅支持一票一件');
    if (input.boxes.length < resolved.service.minPieces) throw new BadRequestException('订单箱数低于服务最小件数');
    const weights = resolved.service.measurementMethod === MeasurementMethod.PER_SHIPMENT ? [normalized.estimatedChargeableKg] : normalized.boxes.map(box => box.estimatedChargeableKg ?? box.weightKg);
    return allowSandbox
      ? this.pricing.quote(customerId, resolved.service.id, normalized.recipientCountryCode, weights, input.recipientPostcode, input.boxes)
      : this.pricing.quoteForCustomerUse(customerId, resolved.service.id, normalized.recipientCountryCode, weights, input.recipientPostcode, input.boxes);
  }
  orderableSuppliers(allowSandbox: boolean) { return this.products.orderableSuppliers(allowSandbox); }
  customerOrderableSuppliers() { return this.products.customerOrderableSuppliers(); }
  publicOrderRoute(supplierId: string, countryCode: string) { return this.products.publicOrderRoute(supplierId, countryCode); }
  resolveOrderRoute(supplierId: string, countryCode: string, allowSandbox: boolean) { return this.products.resolveOrderRoute(supplierId, countryCode, allowSandbox); }
  private async customerImportService(serviceCode: string, country: string) {
    const service = await this.prisma.service.findUnique({ where: { code: serviceCode.trim() }, select: { id: true } });
    if (!service) throw new NotFoundException(`服务代码 ${serviceCode} 不存在`);
    return this.products.resolvePublicServiceRoute(service.id, country);
  }
  private customerImportKey(customerId: string, sourceFileName: string, row: CustomerImportOrderRow) {
    return `excel-customer-${createHash('sha256').update(JSON.stringify({ customerId, sourceFileName, rowNo: row.rowNo, serviceCode: row.serviceCode, order: row.order })).digest('hex').slice(0, 48)}`;
  }
  private async customerImportAttempt(customerId: string, sourceFileName: string, row: CustomerImportOrderRow) {
    const baseKey = this.customerImportKey(customerId, sourceFileName, row);
    const latest = await this.prisma.order.findFirst({
      where: { customerId, idempotencyKey: { startsWith: baseKey } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, idempotencyKey: true, orderNo: true, shipmentStatus: true },
    });
    if (!latest) return { idempotencyKey: baseKey, previousCancelled: false, existing: null };
    if (latest.shipmentStatus !== ShipmentStatus.CANCELLED) return { idempotencyKey: latest.idempotencyKey, previousCancelled: false, existing: latest };
    // A cancelled import is a completed attempt. Derive the next key from that
    // order so concurrent re-uploads still converge on one new order/debit.
    const suffix = createHash('sha256').update(latest.id).digest('hex').slice(0, 16);
    return { idempotencyKey: `${baseKey}-r${suffix}`, previousCancelled: true, existing: null };
  }
  async previewImportForCustomer(customerId: string, sourceFileName: string, rows: CustomerImportOrderRow[]) {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId }, include: { wallets: true } });
    if (!customer) throw new NotFoundException('客户不存在');
    if (new Set<CustomerStatus>([CustomerStatus.FROZEN, CustomerStatus.REJECTED, CustomerStatus.PENDING_REVIEW, CustomerStatus.PENDING_RECHARGE_VERIFICATION]).has(customer.status)) throw new ForbiddenException('客户状态不可下单');
    const totals = new Map<string, Prisma.Decimal>();
    const results = [];
    for (const row of rows) {
      try {
        const attempt = await this.customerImportAttempt(customerId, sourceFileName, row);
        if (attempt.existing) {
          results.push({ rowNo: row.rowNo, status: 'ALREADY_CREATED' as const, orderNo: attempt.existing.orderNo, message: '该行此前已创建且未取消，不会再次扣费。' });
          continue;
        }
        const resolved = await this.customerImportService(row.serviceCode, row.order.recipientCountryCode);
        const quote = await this.quoteForCustomer(customerId, { ...row.order, supplierId: resolved.supplier.id, idempotencyKey: `preview-${row.rowNo}` }, false, resolved.service.id);
        const wallet = customer.wallets.find((item) => item.currency === quote.currency);
        const nextTotal = (totals.get(quote.currency) ?? new Prisma.Decimal(0)).add(quote.total);
        if (!wallet || wallet.balance.lessThan(0) || wallet.balance.lessThan(nextTotal)) throw new ForbiddenException(`${quote.currency} 余额不足，无法覆盖本次导入的累计预扣`);
        totals.set(quote.currency, nextTotal);
        results.push({ rowNo: row.rowNo, status: 'READY' as const, currency: quote.currency, estimatedReceivable: quote.total, ...(attempt.previousCancelled ? { message: '此前订单已取消；确认后将生成新订单并重新预扣。' } : {}) });
      } catch (error) { results.push({ rowNo: row.rowNo, status: 'ERROR' as const, error: customerImportError(error, '预校验失败，请联系管理员核查') }); }
    }
    return results;
  }
  async importForCustomer(customerId: string, sourceFileName: string, rows: CustomerImportOrderRow[]) {
    const results = [];
    for (const row of rows) {
      try {
        const attempt = await this.customerImportAttempt(customerId, sourceFileName, row);
        if (attempt.existing) {
          results.push({ rowNo: row.rowNo, status: 'CREATED' as const, orderId: attempt.existing.id, orderNo: attempt.existing.orderNo, labelStatus: 'PENDING' as const, message: '该行此前已创建且未取消，未再次预扣或生成面单。' });
          continue;
        }
        const resolved = await this.customerImportService(row.serviceCode, row.order.recipientCountryCode);
        const order = await this.createForCustomer(customerId, { ...row.order, supplierId: resolved.supplier.id, idempotencyKey: attempt.idempotencyKey }, { requestedServiceId: resolved.service.id });
        results.push({ rowNo: row.rowNo, status: 'CREATED' as const, orderId: order.id, orderNo: order.orderNo, labelStatus: 'PENDING' as const, message: '下单成功，已完成预扣，正在自动校验并生成面单。' });
      } catch (error) { results.push({ rowNo: row.rowNo, status: 'ERROR' as const, error: customerImportError(error, '导入失败，请联系管理员核查') }); }
    }
    return results;
  }
  async previewImportForAdmin(rows: ImportOrderRow[]) {
    return Promise.all(rows.map(async (row) => {
      try {
        const customer = await this.prisma.customer.findUnique({ where: { id: row.customerId }, include: { wallets: true } });
        if (!customer) throw new NotFoundException('客户不存在');
        if (customer.status !== CustomerStatus.NORMAL) throw new ForbiddenException('客户状态不可下单');
        const previewOrder = { ...row.order, clientReference: normalizeClientReference(row.order.clientReference), recipientCountryCode: await this.pricing.resolveDestinationCountry(row.order.recipientCountryCode), boxes: this.normalizeBoxNumbers(row.order.boxes, `PREVIEW-${row.rowNo}`) } as CreateOrderInput;
        this.assertBoxEstimates(previewOrder);
        const resolved = await this.products.resolveOrderRoute(previewOrder.supplierId, previewOrder.recipientCountryCode, true);
        normalizeRecipientAddress(previewOrder.recipientAddress === undefined ? [previewOrder.recipientAddressLine1, previewOrder.recipientAddressLine2, previewOrder.recipientAddressLine3] : [previewOrder.recipientAddress], resolved.supplier.driverCode);
        if (resolved.supplier.driverCode === 'DPD_RELAY_UK') this.assertDpdInput(previewOrder);
        if (resolved.supplier.driverCode === 'UPS_OFFICIAL') assertUpsInput(previewOrder);
        const service = resolved.service;
        this.assertRouteOptions(previewOrder, resolved.route.fieldSchema);
        await this.assertShipmentInput(previewOrder, resolved.route.fieldSchema);
        if (!service.allowsMultiPiece && previewOrder.boxes.length !== 1) throw new BadRequestException('该服务仅支持一票一件');
        if (previewOrder.boxes.length < service.minPieces) throw new BadRequestException('订单箱数低于服务最小件数');
        const weights = service.measurementMethod === MeasurementMethod.PER_SHIPMENT ? [previewOrder.estimatedChargeableKg] : previewOrder.boxes.map((box) => box.estimatedChargeableKg ?? box.weightKg);
        const quote = await this.pricing.quote(row.customerId, service.id, previewOrder.recipientCountryCode, weights, previewOrder.recipientPostcode, previewOrder.boxes);
        const wallet = customer.wallets.find((item) => item.currency === quote.currency);
        if (!wallet || wallet.balance.lessThan(quote.total) || wallet.balance.lessThan(0)) throw new ForbiddenException(`${quote.currency} 余额不足`);
        return { rowNo: row.rowNo, status: 'READY' as const, currency: quote.currency, estimatedReceivable: quote.total };
      } catch (error) { return { rowNo: row.rowNo, status: 'ERROR' as const, error: error instanceof Error ? error.message : '预校验失败' }; }
    }));
  }
  async importForAdmin(sourceFileName: string, rows: ImportOrderRow[]) {
    const results = [];
    for (const row of rows) {
      try {
        const idempotencyKey = `excel-${createHash('sha256').update(JSON.stringify({ sourceFileName, rowNo: row.rowNo, customerId: row.customerId, order: row.order })).digest('hex').slice(0, 48)}`;
      const order = await this.createForAdmin(row.customerId, { ...row.order, idempotencyKey });
        results.push({
          rowNo: row.rowNo,
          status: 'CREATED' as const,
          orderId: order.id,
          orderNo: order.orderNo,
          labelStatus: 'PENDING' as const,
          message: '下单成功，已完成预扣，正在自动校验并生成面单。',
        });
      } catch (error) { results.push({ rowNo: row.rowNo, status: 'ERROR' as const, error: error instanceof Error ? error.message : '导入失败' }); }
    }
    return results;
  }
  async listForAdmin() {
    const orders = await this.prisma.order.findMany({ include: { reconciliation: { select: { status: true } }, feeLines: { where: { feeType: { startsWith: 'SURCHARGE_' } } }, customer: { select: { id: true, customerNo: true, username: true } }, service: { select: { id: true, code: true, name: true, carrierServiceType: true, supplier: { select: { driverCode: true, environment: true, carrier: { select: { name: true } } } } } }, labels: { select: { id: true, trackingNumber: true, contentType: true, box: { select: { boxNo: true } }, createdAt: true } }, dispatchJob: true }, orderBy: { createdAt: 'desc' } });
    const summaries = await this.tracking?.listSummaries(orders.map(order => order.id), true);
    return orders.map((order) => ({ ...order, carrierTrackingNumber: this.displayTrackingNumber(order), connectorCapabilities: getConnectorDriver(order.service.supplier.driverCode)?.capabilities, dispatch: this.dispatchSummary(order, true), tracking: summaries?.get(order.id) ?? { status: 'PENDING', syncStatus: 'PENDING', lastSyncedAt: null } }));
  }
  async liveForAdmin(revision = '') {
    const orders = await this.prisma.order.findMany({ select: adminLiveOrderSelect, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    const summaries = await this.tracking?.listSummaries(orders.map(order => order.id), true);
    return orderLiveSnapshot(orders.map(order => ({ ...order, dispatchJob: undefined,
      carrierTrackingNumber: this.displayTrackingNumber(order), connectorCapabilities: getConnectorDriver(order.service.supplier.driverCode)?.capabilities,
      dispatch: this.dispatchSummary(order, true), tracking: summaries?.get(order.id) ?? { status: 'PENDING', syncStatus: 'PENDING', lastSyncedAt: null },
    })), revision);
  }
  async liveForCustomer(customerId: string, revision = '') {
    return orderLiveSnapshot(await this.listForCustomer(customerId), revision);
  }
  async getForAdmin(orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        reconciliation: { select: { status: true } },
        customer: { select: { id: true, customerNo: true, username: true, wallets: { select: { currency: true, balance: true } } } },
        service: { include: { supplier: { include: { carrier: { select: { code: true, name: true } } } } } },
        boxes: { include: { items: true } }, feeLines: true,
        labels: { select: { id: true, trackingNumber: true, contentType: true, box: { select: { boxNo: true } }, createdAt: true } },
        connectorCalls: { where: { createdAt: { gte: connectorLogCutoff() } }, orderBy: { createdAt: 'desc' }, take: 20 }, dispatchJob: true,
      },
    });
    if (!order) throw new NotFoundException('订单不存在');
    return { ...order, carrierTrackingNumber: this.displayTrackingNumber(order), boxes: order.boxes.map(box => ({ ...box, carrierTrackingNumber: order.service.supplier.driverCode === 'DPD_RELAY_UK' ? order.labels.find(label => label.box?.boxNo === box.boxNo)?.trackingNumber ?? (order.boxes.length === 1 ? box.carrierTrackingNumber : null) : box.carrierTrackingNumber })), connectorCapabilities: getConnectorDriver(order.service.supplier.driverCode)?.capabilities, dispatch: this.dispatchSummary(order, true) };
  }
  async pauseDispatchForAdmin(orderId: string, operatorId: string) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.prisma.$transaction(async tx => {
          const order = await tx.order.findUnique({ where: { id: orderId }, select: { id: true, orderNo: true, shipmentStatus: true, labels: { select: { id: true } }, dispatchJob: true } });
          if (!order) throw new NotFoundException('订单不存在');
          if (isDispatchPaused(order.dispatchJob) && order.shipmentStatus === ShipmentStatus.UNKNOWN) return { orderId, paused: true, alreadyPaused: true };
          if (!canPauseDispatch(order)) throw new ConflictException('仅可暂停尚未生成面单的待处理或处理中任务，请刷新订单状态');
          const job = order.dispatchJob!;
          const now = new Date();
          const claim = await tx.order.updateMany({ where: { id: orderId, shipmentStatus: order.shipmentStatus, labels: { none: {} }, dispatchJob: { is: { status: { in: [ShipmentDispatchJobStatus.PENDING, ShipmentDispatchJobStatus.PROCESSING] } } } }, data: { shipmentStatus: ShipmentStatus.UNKNOWN } });
          if (claim.count !== 1) throw new ConflictException('订单状态已改变，请刷新后重试');
          const paused = await tx.shipmentDispatchJob.updateMany({ where: { orderId, status: { in: [ShipmentDispatchJobStatus.PENDING, ShipmentDispatchJobStatus.PROCESSING] } }, data: {
            status: ShipmentDispatchJobStatus.UNKNOWN, stage: 'PAUSED', reasonCode: DISPATCH_PAUSE_REASON,
            publicMessage: DISPATCH_PAUSE_MESSAGE, completedAt: now, claimedAt: null,
            errorMessage: [job.errorMessage, `[人工暂停] 操作人=${operatorId}；时间=${now.toISOString()}；原订单状态=${order.shipmentStatus}；原任务状态=${job.status}；原阶段=${job.stage ?? ''}`].filter(Boolean).join('\n'),
          } });
          if (paused.count !== 1) throw new ConflictException('面单任务状态已改变，请刷新后重试');
          return { orderId, paused: true, alreadyPaused: false };
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (attempt < 2 && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') continue;
        throw error;
      }
    }
  }
  async connectorLogsForAdmin(orderId: string, page = 1, pageSize = 20) {
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) throw new BadRequestException('日志分页参数无效');
    if (!await this.prisma.order.findUnique({ where: { id: orderId }, select: { id: true } })) throw new NotFoundException('订单不存在');
    const where = { orderId, createdAt: { gte: connectorLogCutoff() } };
    const [items, total] = await Promise.all([
      this.prisma.connectorCallLog.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.connectorCallLog.count({ where }),
    ]);
    return { items, total, page, pageSize, retentionDays: 30 };
  }
  async getLabelForAdmin(orderId: string, labelId: string) { const label = await this.prisma.shipmentLabel.findFirst({ where: { id: labelId, orderId }, select: { id: true, trackingNumber: true, contentType: true, content: true, sourceContent: true } }); if (!label) throw new NotFoundException('面单不存在'); return this.upsLabels ? this.upsLabels.ensure(label) : label; }
  async getForCustomer(customerId: string, orderId: string) {
    const order = await this.prisma.order.findFirst({ where: { id: orderId, customerId }, select: {
      id: true, orderNo: true, carrierTrackingNumber: true, clientReference: true, currency: true, estimatedChargeableKg: true, supplierActualWeightKg: true, prechargedAmount: true, finalReceivableAmount: true, shipmentStatus: true, feeStatus: true, recipientName: true, recipientCompany: true, recipientPhone: true, recipientCountryCode: true, recipientPostcode: true, recipientCity: true, recipientState: true, recipientAddressRaw: true, recipientAddressLine1: true, recipientAddressLine2: true, recipientAddressLine3: true, createdAt: true,
      service: { select: { code: true, name: true, supplier: { select: { driverCode: true } } } },
      boxes: { select: { id: true, boxNo: true, carrierTrackingNumber: true, weightKg: true, lengthCm: true, widthCm: true, heightCm: true, items: { select: { id: true, chineseName: true, englishName: true, material: true, originCountryCode: true, harmonizedCode: true, sku: true, itemWeightKg: true, itemLengthCm: true, itemWidthCm: true, itemHeightCm: true, quantity: true, unitDeclaredValue: true, declaredValueCurrency: true } } } },
      labels: { select: { id: true, trackingNumber: true, contentType: true, box: { select: { boxNo: true } }, createdAt: true } }, dispatchJob: true,
    } });
    if (!order) throw new NotFoundException('订单不存在');
    return {
      id: order.id, orderNo: order.orderNo, carrierTrackingNumber: this.displayTrackingNumber(order),
      clientReference: order.clientReference, currency: order.currency,
      estimatedChargeableKg: order.estimatedChargeableKg, supplierActualWeightKg: order.supplierActualWeightKg, prechargedAmount: order.prechargedAmount,
      finalReceivableAmount: order.finalReceivableAmount, shipmentStatus: order.shipmentStatus,
      feeStatus: order.feeStatus, createdAt: order.createdAt,
      service: { code: order.service.code, name: order.service.name },
      recipientName: order.recipientName, recipientCompany: order.recipientCompany,
      recipientPhone: order.recipientPhone, recipientCountryCode: order.recipientCountryCode,
      recipientPostcode: order.recipientPostcode, recipientCity: order.recipientCity,
      recipientState: order.recipientState, recipientAddressRaw: order.recipientAddressRaw,
      recipientAddressLine1: order.recipientAddressLine1, recipientAddressLine2: order.recipientAddressLine2, recipientAddressLine3: order.recipientAddressLine3,
      boxes: order.boxes.map((box) => ({
        id: box.id, boxNo: box.boxNo, carrierTrackingNumber: order.service.supplier.driverCode === 'DPD_RELAY_UK' ? order.labels.find(label => label.box?.boxNo === box.boxNo)?.trackingNumber ?? (order.boxes.length === 1 ? box.carrierTrackingNumber : null) : box.carrierTrackingNumber,
        weightKg: box.weightKg, lengthCm: box.lengthCm, widthCm: box.widthCm, heightCm: box.heightCm,
        items: box.items.map((item) => ({ id: item.id, chineseName: item.chineseName, englishName: item.englishName, material: item.material, originCountryCode: item.originCountryCode, harmonizedCode: item.harmonizedCode, sku: item.sku, itemWeightKg: item.itemWeightKg, itemLengthCm: item.itemLengthCm, itemWidthCm: item.itemWidthCm, itemHeightCm: item.itemHeightCm, quantity: item.quantity, unitDeclaredValue: item.unitDeclaredValue, declaredValueCurrency: item.declaredValueCurrency })),
      })),
      labels: order.labels.map((label) => ({ id: label.id, trackingNumber: label.trackingNumber, contentType: label.contentType, box: label.box ? { boxNo: label.box.boxNo } : null, createdAt: label.createdAt })),
      dispatch: this.dispatchSummary(order, false),
    };
  }
  async dispatchStatusesForAdmin(orderIds: string[]) {
    const orders = await this.loadDispatchOrders(orderIds);
    return orders.map((order) => ({ orderId: order.id, orderNo: order.orderNo, dispatch: this.dispatchSummary(order, true) }));
  }
  async dispatchStatusesForCustomer(customerId: string, orderIds: string[]) {
    const ids = this.normalizedOrderIds(orderIds);
    const orders = await this.prisma.order.findMany({ where: { id: { in: ids }, customerId }, include: { labels: { select: { id: true } }, dispatchJob: true } });
    return orders.map((order) => ({ orderId: order.id, orderNo: order.orderNo, dispatch: this.dispatchSummary(order, false) }));
  }
  async getLabelForCustomer(customerId: string, orderId: string, labelId: string) {
    const label = await this.prisma.shipmentLabel.findFirst({ where: { id: labelId, orderId, order: { customerId } }, select: { id: true, trackingNumber: true, contentType: true, content: true, sourceContent: true } });
    if (!label) throw new NotFoundException('面单不存在或无权访问'); return this.upsLabels ? this.upsLabels.ensure(label) : label;
  }

  private async loadDispatchOrders(orderIds: string[]) {
    const ids = this.normalizedOrderIds(orderIds);
    return this.prisma.order.findMany({ where: { id: { in: ids } }, include: { labels: { select: { id: true } }, dispatchJob: true } });
  }

  private normalizedOrderIds(orderIds: string[]) {
    const ids = [...new Set(orderIds.map((value) => value.trim()).filter(Boolean))];
    if (ids.length > 100) throw new BadRequestException('单次最多查询 100 个订单状态');
    return ids;
  }

  dispatchSummary(order: { shipmentStatus: ShipmentStatus; labels: Array<unknown>; dispatchJob: any }, admin: boolean) {
    const job = order.dispatchJob;
    const terminalOrderStatus = order.shipmentStatus;
    const now = Date.now();
    const base = { retryAllowed: false, ...(admin ? { pauseAllowed: canPauseDispatch(order) } : {}) };
    if (terminalOrderStatus === ShipmentStatus.UNKNOWN && isDispatchPaused(job)) return { ...base, status: 'PAUSED', stage: 'PAUSED', reasonCode: DISPATCH_PAUSE_REASON, message: DISPATCH_PAUSE_MESSAGE, lastActivityAt: job?.updatedAt ?? null, ...(admin && job?.errorMessage ? { technicalDetail: job.errorMessage } : {}) };
    if (terminalOrderStatus === ShipmentStatus.UNKNOWN) return { ...base, status: 'UNKNOWN', stage: 'UNKNOWN', reasonCode: 'SUPPLIER_RESULT_UNKNOWN', message: admin && job?.status === ShipmentDispatchJobStatus.UNKNOWN && job.publicMessage ? job.publicMessage : '订单处理结果待确认，请勿重复下单并联系管理员核查', lastActivityAt: job?.updatedAt ?? null };
    if (terminalOrderStatus === ShipmentStatus.FAILED) return { ...base, status: 'FAILED', stage: 'FAILED', reasonCode: job?.reasonCode ?? 'SHIPMENT_FAILED', message: (admin || job?.reasonCode === 'SUPPLIER_REJECTED') && job?.publicMessage ? job.publicMessage : '下单失败，请联系管理员核查', lastActivityAt: job?.updatedAt ?? null, ...(admin && job?.errorMessage ? { technicalDetail: job.errorMessage } : {}) };
    if (terminalOrderStatus === ShipmentStatus.CANCELLED) return { ...base, status: 'CANCELLED', stage: 'CANCELLED', message: '订单已取消', reasonCode: 'ORDER_CANCELLED', lastActivityAt: job?.updatedAt ?? null };
    if (terminalOrderStatus === ShipmentStatus.GENERATED && job?.reasonCode === 'LABEL_PROCESSING_FAILED') return { ...base, status: 'FAILED', stage: 'PDF_PROCESSING', reasonCode: 'LABEL_PROCESSING_FAILED', message: '运单已生成，PDF 处理失败；再次预览/下载仅重做本地转换，不会重复打单', lastActivityAt: job.updatedAt };
    if (terminalOrderStatus === ShipmentStatus.GENERATED || (job?.status === ShipmentDispatchJobStatus.COMPLETED && order.labels.length > 0)) return { ...base, status: 'READY', stage: 'READY', message: '面单已生成，可预览或下载 PDF', reasonCode: 'LABEL_READY', lastActivityAt: job?.updatedAt ?? null };
    if (!job) return { ...base, status: 'BLOCKED', stage: 'UNSUPPORTED', message: '该历史订单未纳入自动面单任务，请联系管理员核查', reasonCode: 'DISPATCH_JOB_MISSING', lastActivityAt: null };
    if (terminalOrderStatus === ShipmentStatus.GENERATING && ['LABEL_WAIT', 'LABEL_POLL'].includes(job.stage) && [ShipmentDispatchJobStatus.PENDING, ShipmentDispatchJobStatus.PROCESSING].includes(job.status)) {
      const stale = job.updatedAt && now - new Date(job.updatedAt).getTime() >= 10 * 60_000;
      const failed = job.reasonCode === 'LABEL_QUERY_FAILED';
      return { ...base, status: stale || failed ? 'STALLED' : job.stage === 'LABEL_POLL' ? 'CREATING' : 'PENDING', stage: job.stage, reasonCode: stale ? 'LABEL_POLL_STALLED' : failed ? 'LABEL_QUERY_FAILED' : 'LABEL_PENDING', message: stale ? '面单查询超过 10 分钟未继续执行，请管理员核查 Worker 状态' : failed ? '供应商面单查询失败，系统将继续查询，请管理员核查错误详情' : '供应商已接单，正在等待 DPD 转单号和面单', lastActivityAt: job.updatedAt, ...(admin && job.errorMessage ? { technicalDetail: job.errorMessage } : {}) };
    }
    const referenceAt = job.status === ShipmentDispatchJobStatus.PROCESSING ? job.startedAt ?? job.claimedAt ?? job.updatedAt : job.queuedAt ?? job.updatedAt;
    if ([ShipmentDispatchJobStatus.PENDING, ShipmentDispatchJobStatus.PROCESSING].includes(job.status) && referenceAt && now - new Date(referenceAt).getTime() >= 10 * 60_000) {
      const waitingWorker = job.status === ShipmentDispatchJobStatus.PENDING;
      return { ...base, status: 'STALLED', stage: job.stage ?? (waitingWorker ? 'QUEUED' : 'PROCESSING'), message: admin ? waitingWorker ? '面单任务超过 10 分钟未被 Worker 领取，请检查 Redis 或 Worker 状态' : '面单生成处理超过 10 分钟，请核查供应商响应' : '面单生成时间较长，请联系管理员核查', reasonCode: waitingWorker ? 'WORKER_NOT_CLAIMED' : 'PROCESSING_TIMEOUT', lastActivityAt: job.updatedAt, ...(admin && job.errorMessage ? { technicalDetail: job.errorMessage } : {}) };
    }
    const status = job.status === ShipmentDispatchJobStatus.PENDING ? 'PENDING' : job.status === ShipmentDispatchJobStatus.PROCESSING ? (job.stage === 'CREATING' ? 'CREATING' : 'VALIDATING') : job.status === ShipmentDispatchJobStatus.COMPLETED ? 'READY' : job.status;
    const fallback = status === 'FAILED' ? '面单生成失败，请联系管理员核查' : status === 'UNKNOWN' ? '面单生成结果未知，请勿重复下单并联系管理员核查' : status === 'BLOCKED' ? '当前服务暂不支持自动生成面单' : status === 'CREATING' ? '正在生成面单' : status === 'VALIDATING' ? '正在校验订单信息' : '订单已受理，正在等待面单生成';
    return { ...base, status, stage: job.stage ?? null, message: admin ? job.publicMessage ?? fallback : fallback, reasonCode: job.reasonCode ?? null, lastActivityAt: job.updatedAt, ...(admin && job.errorMessage ? { technicalDetail: job.errorMessage } : {}) };
  }
  private assertDpdInput(input: CreateOrderInput) {
    if (!input.recipientPhone?.trim() || input.boxes.length < 1 || input.boxes.length > 999) throw new BadRequestException('DPD 英国本土需要收件电话，件数必须在 1–999 之间');
    if (!input.recipientName?.trim() || Array.from(input.recipientName.trim()).length > 40) throw new BadRequestException('DPD 收件人姓名必须填写且最长 40 字符');
  }
  private assertBoxEstimates(input: CreateOrderInput) {
    const estimates = input.boxes.map((box) => box.estimatedChargeableKg);
    if (!estimates.some((weight) => weight !== undefined)) return;
    if (estimates.some((weight) => !weight || !/^\d+(\.\d{1,3})?$/.test(weight) || Number(weight) <= 0)) throw new BadRequestException('每个箱子都必须填写大于 0 的预估收费重，最多保留 3 位小数');
    const total = estimates.reduce((sum, weight) => sum.plus(weight!), new Prisma.Decimal(0));
    if (!total.equals(new Prisma.Decimal(input.estimatedChargeableKg))) throw new BadRequestException('整票预估收费重必须等于各箱预估收费重之和');
  }
  private async assertShipmentInput(input: CreateOrderInput, routeSchema: { declarationRequired?: string[]; carrierRules?: { packageMaxWeightKg?: number | null } } = {}) {
    const required = new Set<string>(await this.settings.requiredDeclarationFields());
    for (const field of routeSchema.declarationRequired ?? []) required.add(field);
    const needs = (field: string) => required.has(field);
    const boxNos = new Set<string>();
    const declarationCurrencies = new Set<string>();
    for (const box of input.boxes) {
      const boxNo = box.boxNo?.trim();
      if (!boxNo) throw new BadRequestException('系统未能生成箱号');
      if (boxNos.has(boxNo)) throw new BadRequestException(`箱号重复：${boxNo}`);
      boxNos.add(boxNo);
      if ([box.weightKg, box.lengthCm, box.widthCm, box.heightCm].some((value) => !Number.isFinite(Number(value)) || Number(value) <= 0)) throw new BadRequestException(`箱号 ${boxNo} 的重量和尺寸必须大于 0`);
      const packageMaxWeightKg = routeSchema.carrierRules?.packageMaxWeightKg;
      if (packageMaxWeightKg && Number(box.weightKg) > packageMaxWeightKg) throw new BadRequestException(`箱号 ${boxNo} 超出该线路单箱 ${packageMaxWeightKg} kg 限制`);
      if (!box.items.length) throw new BadRequestException(`箱号 ${boxNo} 至少需要一条申报明细`);
      let declaredNetWeight = 0;
      for (const item of box.items) {
        const missing = (field: string, label: string, value: unknown) => {
          if (!needs(field) || (value !== undefined && value !== null && String(value).trim() !== '')) return;
          const routeReason = routeSchema.declarationRequired?.includes(field) ? '（所选线路强制要求，系统设置为非必填也不能省略）' : '';
          throw new BadRequestException(`箱号 ${boxNo} 的申报明细缺少${label}${routeReason}`);
        };
        missing('chineseName', '中文品名', item.chineseName); missing('englishName', '英文品名', item.englishName); missing('material', '材质', item.material); missing('originCountryCode', '原产国', item.originCountryCode); missing('harmonizedCode', 'HS 编码', item.harmonizedCode); missing('declaredValueCurrency', '申报币种', item.declaredValueCurrency);
        if (needs('quantity') && (!Number.isInteger(item.quantity) || item.quantity! < 1)) throw new BadRequestException(`箱号 ${boxNo} 的申报数量必须为正整数`);
        if (item.quantity !== undefined && (!Number.isInteger(item.quantity) || item.quantity < 1)) throw new BadRequestException(`箱号 ${boxNo} 的申报数量必须为正整数`);
        if (needs('itemWeightKg') && (!Number.isFinite(Number(item.itemWeightKg)) || Number(item.itemWeightKg) <= 0)) throw new BadRequestException(`箱号 ${boxNo} 的申报货品净重必须大于 0`);
        if (item.itemWeightKg !== undefined && item.itemWeightKg !== '' && (!Number.isFinite(Number(item.itemWeightKg)) || Number(item.itemWeightKg) <= 0)) throw new BadRequestException(`箱号 ${boxNo} 的申报货品净重必须大于 0`);
        declaredNetWeight += Number(item.itemWeightKg ?? 0);
        if (needs('unitDeclaredValue') && (!Number.isFinite(Number(item.unitDeclaredValue)) || Number(item.unitDeclaredValue) <= 0)) throw new BadRequestException(`箱号 ${boxNo} 的申报单价必须大于 0`);
        if (item.unitDeclaredValue !== undefined && item.unitDeclaredValue !== '' && (!Number.isFinite(Number(item.unitDeclaredValue)) || Number(item.unitDeclaredValue) <= 0)) throw new BadRequestException(`箱号 ${boxNo} 的申报单价必须大于 0`);
        if (item.declaredValueCurrency) declarationCurrencies.add(item.declaredValueCurrency);
      }
      if (declaredNetWeight > Number(box.weightKg) + 0.000001) throw new BadRequestException(`箱号 ${boxNo} 的申报货品净重合计不得超过箱子实重`);
    }
    if (declarationCurrencies.size > 1) throw new BadRequestException('同一票订单的申报明细必须使用同一币种');
  }
  private assertRouteOptions(input: CreateOrderInput, schema: { shipmentOptions: Array<{ code: string }>; customsMode: string }) {
    const allowed = new Set(schema.shipmentOptions.map((item) => item.code));
    const used: Array<[string, boolean]> = [['taxWith', (input.taxWith ?? 0) !== 0], ['deliveryWith', Boolean(input.deliveryWith)], ['exportWith', (input.exportWith ?? 0) !== 0], ['importWith', (input.importWith ?? 0) !== 0], ['shipmentAttrs', Boolean(input.shipmentAttrs?.length)]];
    for (const [code, value] of used) if (value && !allowed.has(code)) throw new BadRequestException(`当前供应商国家路由未启用字段：${code}`);
    if ((input.taxWith === 3 || input.taxWith === 4) && !input.taxNumber?.trim()) throw new BadRequestException('交税方式为自主税号或自税递延时必须填写税号');
  }
  private normalizeBoxNumbers(boxes: BoxInput[], orderNo: string): Array<BoxInput & { boxNo: string }> {
    const used = new Set(boxes.map((box) => box.boxNo?.trim()).filter((boxNo): boxNo is string => Boolean(boxNo)));
    let sequence = 1;
    return boxes.map((box) => {
      const supplied = box.boxNo?.trim();
      if (supplied) return { ...box, boxNo: supplied };
      let generated = `${orderNo}-${String(sequence).padStart(3, '0')}`;
      while (used.has(generated)) generated = `${orderNo}-${String(++sequence).padStart(3, '0')}`;
      used.add(generated); sequence += 1;
      return { ...box, boxNo: generated };
    });
  }
  private normalizeItem(item: ItemInput) { return { chineseName: item.chineseName?.trim() || null, englishName: item.englishName?.trim() || null, material: item.material?.trim() || null, originCountryCode: item.originCountryCode?.trim().toUpperCase() || null, harmonizedCode: item.harmonizedCode?.trim() || null, quantity: item.quantity ?? null, unitDeclaredValue: item.unitDeclaredValue?.trim() || null, declaredValueCurrency: item.declaredValueCurrency ?? null, sku: item.sku?.trim() || null, itemWeightKg: item.itemWeightKg?.trim() || null, itemLengthCm: item.itemLengthCm?.trim() || null, itemWidthCm: item.itemWidthCm?.trim() || null, itemHeightCm: item.itemHeightCm?.trim() || null }; }
  private number(prefix: string) { return prefix === 'ORD' ? `ORD-${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}` : `${prefix}-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${randomUUID().slice(0, 8).toUpperCase()}`; }
}
