import { baseFreightReview, invoiceSettlement } from './invoice-settlement';
import { reconciliationChargeableWeight } from './reconciliation-weight';
import { matchFedExPackages, type FedExBillPackage } from './fedex-package-matching';
import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { ActualDataSource, CancellationRefundStatus, CustomerStatus, FeeStatus, MeasurementMethod, Prisma, ReconciliationStatus, ShipmentStatus, SupplierBillImportStatus, SupplierBillMatchStatus, WalletLedgerType } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../database/prisma.service';
import { BalanceAlertsService } from '../balance-alerts/balance-alerts.service';
import { PricingService } from '../pricing/pricing.service';
import { readFedExInvoice } from './fedex-invoice';
import { fedexFeeBreakdown } from './fedex-fees';
import { buildCustomerBill, customerBillWhere, type CustomerBillFilter } from './customer-bill-export';
import { orderPrechargeFeeSelect, orderPrechargeFeeWhere } from './order-precharge-breakdown';
import { reconciliationCharges } from './reconciliation-charges';
import { buildWeeklyPrecharge, weeklyPrechargeRange, weeklyPrechargeSelect, weeklyPrechargeWhere, type WeeklyPrechargeFilter } from './weekly-precharge-export';

type ImportedRow = {
  lineNo: number;
  trackingNumber?: string;
  supplierActualWeightKg?: string;
  finalChargeableWeightKg?: string;
  supplierFinalCost?: string;
  currency?: 'EUR' | 'GBP';
  matchIssue?: string;
  rawData: Record<string, unknown>;
};

const orderMatchSelect = {
  id: true, carrierTrackingNumber: true, shipmentStatus: true, feeStatus: true, currency: true,
  service: { select: { supplierId: true, supplier: { select: { carrierId: true, driverCode: true } } } },
  reconciliation: { select: { id: true } },
} satisfies Prisma.OrderSelect;
type MatchOrder = Prisma.OrderGetPayload<{ select: typeof orderMatchSelect }>;
const activeOrder = { shipmentStatus: { not: ShipmentStatus.CANCELLED }, feeStatus: { not: FeeStatus.REFUNDED } } satisfies Prisma.OrderWhereInput;
const boxSelect = {
  id: true, boxNo: true, weightKg: true, lengthCm: true, widthCm: true, heightCm: true,
  carrierTrackingNumber: true, finalChargeableWeightKg: true, label: { select: { trackingNumber: true } },
} satisfies Prisma.OrderBoxSelect;
const reviewOrderSelect = {
  id: true, orderNo: true, carrierTrackingNumber: true, createdAt: true, currency: true,
  shipmentStatus: true, feeStatus: true, prechargedAmount: true, estimatedChargeableKg: true,
  supplierActualWeightKg: true, finalChargeableWeightKg: true, supplierFinalCost: true,
  customerId: true, serviceId: true, recipientCountryCode: true, recipientPostcode: true,
  customer: { select: { customerNo: true, username: true } },
  service: { select: { name: true, measurementMethod: true } },
  boxes: { select: boxSelect, orderBy: { boxNo: 'asc' } },
} satisfies Prisma.OrderSelect;
type ReviewOrder = Prisma.OrderGetPayload<{ select: typeof reviewOrderSelect }>;

const latestPreInvoiceRecalculation = {
  where: { reconciliationId: null },
  orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  take: 1,
} satisfies Prisma.OrderPriceRecalculationFindManyArgs;

function canRecalculateBeforeInvoice(order: {
  shipmentStatus: ShipmentStatus;
  feeStatus: FeeStatus;
  reconciliation?: { id: string } | null;
}) {
  return !order.reconciliation && order.shipmentStatus !== ShipmentStatus.CANCELLED
    && (order.feeStatus === FeeStatus.PRECHARGED || order.feeStatus === FeeStatus.FINAL_WEIGHT_PENDING);
}

type CreateImportInput = {
  supplierId: string;
  channelId?: string;
  originalFilename: string;
  currency: 'EUR' | 'GBP';
  billingPeriodFrom?: string;
  billingPeriodTo?: string;
  rows: ImportedRow[];
};

@Injectable()
export class BillingService {
  async exportCustomerBill(filter: CustomerBillFilter) {
    const where = customerBillWhere(filter);
    const records = await this.prisma.orderReconciliation.findMany({ where, take: 20001,
      orderBy: [{ order: { createdAt: 'asc' } }, { id: 'asc' }], include: {
        order: { include: { customer: { select: { username: true } }, service: { select: { name: true } }, boxes: { orderBy: { boxNo: 'asc' } }, feeLines: true } },
        recalculations: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 },
      },
    });
    if (!records.length) throw new BadRequestException('当前筛选范围没有已出账提单');
    if (records.length > 20000) throw new BadRequestException('单次最多导出 20000 票，请缩小日期范围或选择客户');
    const countries = await this.prisma.country.findMany({ select: { code: true, chineseName: true } });
    return buildCustomerBill(records, new Map(countries.map(country => [country.code, country.chineseName])), filter);
  }

  async exportWeeklyPrecharge(filter: WeeklyPrechargeFilter) {
    const range = weeklyPrechargeRange(filter);
    const [first, ...remaining] = await this.prisma.order.findMany({
      where: weeklyPrechargeWhere(filter, range),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: weeklyPrechargeSelect,
    });
    if (!first) throw new BadRequestException('所选日期范围内没有符合条件的该客户、该币种运单');
    const countries = await this.prisma.country.findMany({
      where: { code: { in: [...new Set([first, ...remaining].map(order => order.recipientCountryCode))] } },
      select: { code: true, chineseName: true },
    });
    return buildWeeklyPrecharge([first, ...remaining], range, new Map(countries.map(country => [country.code, country.chineseName])));
  }

  constructor(private readonly prisma: PrismaService, private readonly balanceAlerts: BalanceAlertsService, private readonly pricing: PricingService) {}

  listSupplierConnections() {
    return this.prisma.supplier.findMany({
      select: { id: true, carrierId: true, name: true, driverCode: true, environment: true, carrier: { select: { name: true } } },
      orderBy: { name: 'asc' },
    });
  }

  listImports() {
    return this.prisma.supplierBillImportBatch.findMany({
      include: { supplier: { select: { code: true, name: true } }, channel: { select: { code: true, name: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getImport(batchId: string) {
    const batch = await this.prisma.supplierBillImportBatch.findUnique({
      where: { id: batchId },
      include: { supplier: { select: { code: true, name: true } }, channel: { select: { code: true, name: true } }, lines: { include: { order: { select: { id: true, orderNo: true, carrierTrackingNumber: true, feeStatus: true } }, reconciliation: true }, orderBy: { lineNo: 'asc' } } },
    });
    if (!batch) throw new NotFoundException('账单导入批次不存在');
    return { ...batch, lines: batch.lines.map((line) => ({ ...line, feeBreakdown: fedexFeeBreakdown(line.rawData) })) };
  }

  async uploadFedExInvoice(input: Pick<CreateImportInput, 'supplierId' | 'channelId'>, file: { originalname: string; buffer: Buffer } | undefined, createdById: string) {
    if (!file || !/\.xlsx$/i.test(file.originalname)) throw new BadRequestException('请选择 FedEx .xlsx 账单');
    const filename = Buffer.from(file.originalname, 'latin1').toString('utf8');
    return this.createImport({
      ...input, originalFilename: filename.includes('\uFFFD') ? file.originalname : filename,
      ...readFedExInvoice(file.buffer),
    }, createdById, true);
  }

  async createImport(input: CreateImportInput, createdById: string, fedex = false) {
    if (!input.rows.length) throw new BadRequestException('账单中至少需要一条明细');
    if (new Set(input.rows.map((row) => row.lineNo)).size !== input.rows.length) throw new BadRequestException('账单行号不可重复');
    const supplier = await this.prisma.carrierChannel.findUnique({
      where: { id: input.supplierId },
      select: { id: true, suppliers: { where: { driverCode: 'FEDEX_RELAY' }, select: { id: true } } },
    });
    if (!supplier) throw new NotFoundException('供应商不存在');
    if (fedex && !supplier.suppliers.some(({ id }) => !input.channelId || input.channelId === id)) {
      throw new BadRequestException('请选择已配置 FedEx 的承运商或供应商连接');
    }
    if (input.channelId) {
      const channel = await this.prisma.supplier.findFirst({ where: { id: input.channelId, carrierId: input.supplierId } });
      if (!channel) throw new BadRequestException('渠道不存在或不属于该供应商');
    }

    const counts = new Map<string, number>();
    for (const row of input.rows) {
      const trackingNumber = row.trackingNumber?.trim();
      if (trackingNumber) counts.set(trackingNumber, (counts.get(trackingNumber) ?? 0) + 1);
    }
    const orders = await this.prisma.order.findMany({
      where: { carrierTrackingNumber: { in: [...counts.keys()] } },
      select: orderMatchSelect,
    });
    const byTracking = new Map(orders.map((order) => [order.carrierTrackingNumber, order]));
    const lines = input.rows.map((row) => {
      const trackingNumber = row.trackingNumber?.trim() ?? '';
      const issue = (counts.get(trackingNumber) ?? 0) > 1 ? '同一批次有重复运单号，请核实后重新导入' : undefined;
      return this.matchRow({ ...row, matchIssue: row.matchIssue ?? issue }, input, byTracking.get(trackingNumber), fedex);
    });
    const matchedRows = lines.filter((line) => line.matchStatus === SupplierBillMatchStatus.MATCHED).length;
    const unmatchedRows = lines.length - matchedRows;
    return this.prisma.supplierBillImportBatch.create({
      data: {
        supplierId: input.supplierId,
        channelId: input.channelId,
        originalFilename: input.originalFilename,
        currency: input.currency,
        billingPeriodFrom: input.billingPeriodFrom ? new Date(input.billingPeriodFrom) : undefined,
        billingPeriodTo: input.billingPeriodTo ? new Date(input.billingPeriodTo) : undefined,
        status: unmatchedRows ? SupplierBillImportStatus.PARTIALLY_MATCHED : SupplierBillImportStatus.MATCHED,
        totalRows: lines.length,
        matchedRows,
        unmatchedRows,
        createdById,
        lines: { create: lines },
      },
      include: { lines: { orderBy: { lineNo: 'asc' } } },
    });
  }

  async applyImport(batchId: string, createdById: string) {
    await this.prisma.$transaction(async (tx) => {
      const batch = await tx.supplierBillImportBatch.findUnique({
        where: { id: batchId }, include: { lines: { where: { matchStatus: SupplierBillMatchStatus.MATCHED } } },
      });
      if (!batch) throw new NotFoundException('账单导入批次不存在');
      if (batch.status === SupplierBillImportStatus.APPLIED) throw new ConflictException('该账单批次已应用，不能重复处理');
      const matched = batch.lines.filter((line) => line.orderId && line.matchStatus === SupplierBillMatchStatus.MATCHED);
      if (!matched.length) throw new BadRequestException('没有可应用的已匹配账单明细');

      let applied = 0;
      for (const line of matched) {
        const order = await tx.order.findUniqueOrThrow({
          where: { id: line.orderId! },
          select: {
            ...orderMatchSelect, prechargedAmount: true,
            boxes: { select: boxSelect },
          },
        });
        const result = this.matchRow({
          lineNo: line.lineNo,
          trackingNumber: line.trackingNumber ?? undefined,
          currency: line.currency ?? undefined,
          rawData: line.rawData as Record<string, unknown>,
        }, { ...batch, channelId: batch.channelId ?? undefined }, order, this.isFedExLine(line.rawData));
        if (result.matchStatus !== SupplierBillMatchStatus.MATCHED) {
          await tx.supplierBillImportLine.update({
            where: { id: line.id }, data: { matchStatus: result.matchStatus, matchMessage: result.matchMessage },
          });
          continue;
        }
        await tx.order.update({
          where: { id: line.orderId! },
          data: {
            supplierActualWeightKg: line.supplierActualWeightKg ?? undefined,
            finalChargeableWeightKg: line.finalChargeableWeightKg ?? undefined,
            supplierFinalCost: line.supplierFinalCost ?? undefined,
            actualDataSource: ActualDataSource.BILL_EXCEL_IMPORT,
            feeStatus: FeeStatus.RECONCILIATION_PENDING,
          },
        });
        for (const box of this.fedexBoxWeights(order.boxes, line)) {
          await tx.orderBox.update({ where: { id: box.boxId }, data: { finalChargeableWeightKg: box.finalChargeableWeightKg } });
        }
        await tx.orderReconciliation.create({
          data: {
            orderId: line.orderId!,
            sourceLineId: line.id,
            prechargedAmount: order.prechargedAmount,
            currency: order.currency,
            createdById,
          },
        });
        await tx.supplierBillImportLine.update({ where: { id: line.id }, data: { matchStatus: SupplierBillMatchStatus.APPLIED, matchMessage: '已写入订单实际数据，等待会计确认差额' } });
        applied++;
      }
      await tx.supplierBillImportBatch.update({
        where: { id: batchId },
        data: {
          status: applied ? SupplierBillImportStatus.APPLIED : SupplierBillImportStatus.PARTIALLY_MATCHED,
          appliedAt: applied ? new Date() : undefined, matchedRows: applied, unmatchedRows: batch.totalRows - applied,
        },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 60_000 });
    return this.getImport(batchId);
  }

  listReconciliations() {
    return this.prisma.orderReconciliation.findMany({
      where: { order: activeOrder },
      include: {
        order: {
          include: {
            customer: { select: { customerNo: true, username: true } },
            service: { select: { code: true, name: true, measurementMethod: true } },
            boxes: { select: { id: true, boxNo: true, finalChargeableWeightKg: true }, orderBy: { boxNo: 'asc' } },
          },
        },
        sourceLine: {
          include: {
            batch: {
              select: {
                originalFilename: true,
                supplier: { select: { code: true, name: true } },
              },
            },
          },
        },
        recalculations: { orderBy: { createdAt: 'desc' }, take: 10 },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async listReconciliationOrders() {
    const orders = await this.prisma.order.findMany({
      where: activeOrder,
      select: {
        ...reviewOrderSelect,
        customer: { select: { id: true, customerNo: true, username: true } }, service: { select: { id: true, name: true, measurementMethod: true } },
        estimatedChargeableKg: true, finalChargeableWeightKg: true,
        priceRecalculations: { ...latestPreInvoiceRecalculation, select: { chargeableWeightsKg: true } },
        reconciliation: {
          select: {
            id: true, status: true, finalAmount: true,
            sourceLine: { select: { supplierFinalCost: true, currency: true, rawData: true } },
            recalculations: { orderBy: { createdAt: 'desc' }, take: 1, select: { quoteSnapshot: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    const results: any[] = new Array(orders.length);
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(4, orders.length) }, async () => {
      while (cursor < orders.length) {
        const index = cursor++;
        const { reconciliation, priceRecalculations = [], ...order } = orders[index];
        const canEstimate = canRecalculateBeforeInvoice(orders[index]);
        let quote: unknown = reconciliation?.recalculations[0]?.quoteSnapshot;
        if (canEstimate && priceRecalculations[0]) {
          quote = { calculatedChargeableWeightsKg: priceRecalculations[0].chargeableWeightsKg };
        }
        if (reconciliation?.status === ReconciliationStatus.PENDING_FINANCE_CONFIRMATION) {
          try { ({ quote } = await this.quoteReviewOrder(order, order.createdAt, [], reconciliation.sourceLine.rawData)); }
          catch (error) { if (!(error instanceof HttpException)) throw error; quote = null; }
        }
      const cost = this.compareSupplierCost(reconciliation?.sourceLine, quote);
      results[index] = {
        ...order,
        systemChargeableWeightKg: reconciliationChargeableWeight(quote),
        baseCostAnomaly: reconciliation?.status === ReconciliationStatus.PENDING_FINANCE_CONFIRMATION && cost.baseReview.anomaly,
        baseCostAnomalyReason: cost.baseReview.reason,
        reconciliationId: reconciliation?.id,
        canRecalculateBeforeInvoice: canEstimate,
        status: reconciliation?.status ?? 'AWAITING_INVOICE',
        finalAmount: reconciliation?.finalAmount,
        costDifference: cost.baseReview.difference,
        costComparisonIncomplete: Boolean(reconciliation) && cost.baseReview.difference == null,
        baseCostDifference: cost.baseReview.difference,
      };
      }
    }));
    return results;
  }

  async getReconciliationOrder(orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, ...activeOrder },
      select: {
        ...reviewOrderSelect,
        priceRecalculations: { ...latestPreInvoiceRecalculation, select: { quoteSnapshot: true, createdAt: true } },
        feeLines: {
          where: { OR: [orderPrechargeFeeWhere, { feeType: 'FINAL_RECEIVABLE', isFinal: true }, { feeType: 'RECONCILIATION_REOPEN' }] },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { ...orderPrechargeFeeSelect, id: true, createdAt: true, isFinal: true },
        },
        reconciliation: {
          include: {
            sourceLine: { include: { batch: { select: { id: true, originalFilename: true, currency: true, supplier: { select: { name: true } } } } } },
            recalculations: { orderBy: { createdAt: 'desc' }, take: 1 },
          },
        },
      },
    });
    if (!order) throw new NotFoundException('有效订单不存在');
    const { reconciliation, feeLines = [], priceRecalculations = [], ...detail } = order;
    const canEstimate = canRecalculateBeforeInvoice(order);
    const preInvoice = canEstimate ? priceRecalculations[0] : undefined;
    const confirmed = feeLines.find(line => line.feeType === 'FINAL_RECEIVABLE' && line.isFinal)?.snapshot as {
      reconciliationId?: string; quoteSnapshot?: Prisma.JsonValue;
    } | null | undefined;
    let quote: unknown = reconciliation?.status === ReconciliationStatus.CONFIRMED && confirmed?.reconciliationId === reconciliation.id
      ? confirmed?.quoteSnapshot ?? reconciliation.recalculations[0]?.quoteSnapshot
      : reconciliation?.recalculations[0]?.quoteSnapshot ?? preInvoice?.quoteSnapshot;
    let quoteError: string | undefined;
    if (reconciliation?.status === ReconciliationStatus.PENDING_FINANCE_CONFIRMATION) {
      try {
        ({ quote } = await this.quoteReviewOrder(order, order.createdAt, [], reconciliation.sourceLine.rawData));
      } catch (error) {
        if (!(error instanceof HttpException)) throw error;
        quote = null; quoteError = error.message;
      }
    }
    const reopenHistory = feeLines.filter(line => line.feeType === 'RECONCILIATION_REOPEN').slice(0, 10)
      .map(({ id, createdAt, snapshot }) => ({ id, createdAt, snapshot }));
    const prechargeFees = feeLines.filter(line => orderPrechargeFeeWhere.feeType.in.includes(line.feeType) && !line.isFinal);
    return {
      order: detail, reconciliation, quote, quoteError, reopenHistory,
      canRecalculateBeforeInvoice: canEstimate,
      preInvoiceRecalculatedAt: preInvoice?.createdAt,
      charges: reconciliationCharges({ ...detail, feeLines: prechargeFees }, quote, reconciliation),
      systemChargeableWeightKg: reconciliationChargeableWeight(quote),
      supplierFeeBreakdown: fedexFeeBreakdown(reconciliation?.sourceLine.rawData),
      cost: this.compareSupplierCost(reconciliation?.sourceLine, quote),
    };
  }

  listCancellationRefunds() {
    return this.prisma.cancellationRefundCase.findMany({ include: { order: { include: { customer: { select: { customerNo: true, username: true, wallets: { select: { id: true, currency: true, balance: true } } } }, service: { select: { code: true, name: true } } } } }, orderBy: { createdAt: 'desc' } });
  }

  async confirmCancellationRefund(caseId: string, input: { approved: boolean; confirmationNote?: string }, confirmedById: string) {
    return this.prisma.$transaction(async (tx) => {
      const item = await tx.cancellationRefundCase.findUnique({ where: { id: caseId }, include: { order: { include: { customer: { include: { wallets: true } } } } } });
      if (!item) throw new NotFoundException('取消退款待办不存在');
      if (item.status !== CancellationRefundStatus.PENDING_FINANCE_CONFIRMATION) throw new ConflictException('该取消退款待办已处理，不能重复确认');
      if (item.order.shipmentStatus !== ShipmentStatus.CANCELLED || item.order.feeStatus === FeeStatus.REFUNDED) throw new ConflictException('只有已取消且未退款的历史订单可以处理该退款记录');
      if (!input.approved) return tx.cancellationRefundCase.update({ where: { id: caseId }, data: { status: CancellationRefundStatus.REJECTED, confirmedById, confirmationNote: input.confirmationNote, confirmedAt: new Date() } });
      const wallet = item.order.customer.wallets.find((value) => value.currency === item.currency);
      if (!wallet) throw new NotFoundException('客户对应币种的钱包不存在');
      const balanceAfter = wallet.balance.plus(item.refundAmount);
      await tx.customerWallet.update({ where: { id: wallet.id }, data: { balance: balanceAfter, version: { increment: 1 } } });
      await tx.walletLedger.create({ data: { ledgerNo: this.number('LED'), walletId: wallet.id, type: WalletLedgerType.CANCELLATION_REFUND, amount: item.refundAmount, balanceBefore: wallet.balance, balanceAfter, relatedOrderId: item.orderId, reason: `订单 ${item.order.orderNo} 取消退款`, operatorId: confirmedById } });
      await this.balanceAlerts.evaluateInTransaction(tx, { customerId: item.order.customerId, customerNo: item.order.customer.customerNo, username: item.order.customer.username, walletId: wallet.id, currency: item.currency, balance: balanceAfter });
      await tx.order.update({ where: { id: item.orderId }, data: { feeStatus: FeeStatus.REFUNDED } });
      const updated = await tx.cancellationRefundCase.update({ where: { id: caseId }, data: { status: CancellationRefundStatus.CONFIRMED, confirmedById, confirmationNote: input.confirmationNote, confirmedAt: new Date() } });
      return { refund: updated, walletBalance: balanceAfter };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async recalculateBeforeInvoice(orderId: string, createdById: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { ...reviewOrderSelect, supplierRouteSnapshot: true, reconciliation: { select: { id: true } } },
    });
    if (!order) throw new NotFoundException('运单不存在');
    if (!canRecalculateBeforeInvoice(order)) throw new ConflictException('仅待供应商账单且仍有预扣记录的运单可按下单数据重算');

    const asOfDate = order.createdAt;
    const savedEstimates = (order.supplierRouteSnapshot as { boxEstimatedChargeableKg?: unknown } | null)?.boxEstimatedChargeableKg;
    const estimatesByBox = new Map<string, string>();
    if (Array.isArray(savedEstimates)) {
      for (const entry of savedEstimates) {
        if (typeof entry?.boxNo === 'string' && typeof entry.estimatedChargeableKg === 'string') {
          estimatesByBox.set(entry.boxNo, entry.estimatedChargeableKg);
        }
      }
    }
    const weights = order.service.measurementMethod === MeasurementMethod.PER_SHIPMENT
      ? [order.estimatedChargeableKg.toString()]
      : order.boxes.map(box => estimatesByBox.get(box.boxNo) ?? box.weightKg.toString());
    if (!weights.length || weights.some(weight => !/^\d+(\.\d+)?$/.test(weight) || new Prisma.Decimal(weight).lte(0))) {
      throw new BadRequestException('下单预估收费重缺失或无效，无法重算');
    }
    const quote = await this.pricing.quote(order.customerId, order.serviceId, order.recipientCountryCode, weights, order.recipientPostcode,
      order.boxes.map(box => ({
        lengthCm: box.lengthCm.toString(), widthCm: box.widthCm.toString(), heightCm: box.heightCm.toString(), weightKg: box.weightKg.toString(),
      })), { asOf: asOfDate });
    if (quote.currency !== order.currency) throw new ConflictException('重算币种与订单币种不同，请核对成本表');

    return this.prisma.$transaction(async tx => {
      const current = await tx.order.findUnique({
        where: { id: orderId },
        select: { shipmentStatus: true, feeStatus: true, reconciliation: { select: { id: true } } },
      });
      if (!current || !canRecalculateBeforeInvoice(current)) throw new ConflictException('运单状态已变化，请刷新后按当前状态重算');
      return this.saveRecalculation(tx, { orderId, reconciliationId: null }, asOfDate, quote, createdById);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async recalculate(reconciliationId: string, input: { boxes?: Array<{ boxId: string; finalChargeableWeightKg: string }> }, createdById: string) {
    const reconciliation = await this.prisma.orderReconciliation.findUnique({
      where: { id: reconciliationId }, include: { sourceLine: { select: { rawData: true } }, order: { select: reviewOrderSelect } },
    });
    if (!reconciliation) throw new NotFoundException('对账记录不存在');
    this.ensureRecalculationAllowed(reconciliation);
    const asOfDate = reconciliation.order.createdAt;
    if (Number.isNaN(asOfDate.valueOf())) throw new BadRequestException('重算计费日期无效');
    const { quote } = await this.quoteReviewOrder(reconciliation.order, asOfDate, input.boxes, reconciliation.sourceLine.rawData);
    const record = await this.prisma.$transaction(async (tx) => {
      const current = await tx.orderReconciliation.findUniqueOrThrow({
        where: { id: reconciliationId },
        include: { order: { select: { shipmentStatus: true, feeStatus: true } } },
      });
      this.ensureRecalculationAllowed(current);
      if (reconciliation.order.service.measurementMethod === MeasurementMethod.PER_BOX) {
        for (const box of input.boxes ?? []) {
          await tx.orderBox.update({ where: { id: box.boxId }, data: { finalChargeableWeightKg: box.finalChargeableWeightKg } });
        }
      }
      return this.saveRecalculation(tx, { orderId: reconciliation.orderId, reconciliationId }, asOfDate, quote, createdById);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { ...record, quote };
  }

  private ensureRecalculationAllowed(item: { status: ReconciliationStatus; order: { shipmentStatus: ShipmentStatus; feeStatus: FeeStatus } }) {
    if (item.order.shipmentStatus === ShipmentStatus.CANCELLED || item.order.feeStatus === FeeStatus.REFUNDED) throw new ConflictException('已取消或已退款订单不能重算');
    if (item.status !== ReconciliationStatus.PENDING_FINANCE_CONFIRMATION) throw new ConflictException('只有待会计确认的订单可以重算');
  }

  private async quoteReviewOrder(order: ReviewOrder, asOfDate: Date, boxes: Array<{ boxId: string; finalChargeableWeightKg: string }> = [], rawData?: unknown) {
    const packages = ((rawData as any)?.packages ?? []) as FedExBillPackage[];
    let matchedPackages = new Map<string, FedExBillPackage>();
    if (this.isFedExLine(rawData) && packages.length) {
      matchedPackages = matchFedExPackages(order.boxes, packages);
      if (matchedPackages.size !== order.boxes.length) {
        const call = await this.prisma.connectorCallLog.findFirst({ where: { orderId: order.id, driverCode: 'FEDEX_RELAY', operation: 'CREATE_SHIPMENT', status: 'SUCCESS' },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { requestPayload: true, responsePayload: true } });
        matchedPackages = matchFedExPackages(order.boxes, packages, call);
      }
      const missing = order.boxes.filter(box => !matchedPackages.has(box.id));
      if (missing.length || packages.length !== order.boxes.length) throw new BadRequestException(`账单包裹无法匹配系统箱号：${missing.map(box => box.boxNo).join('、') || '箱数不一致'}。请核实逐箱运单号，不能按旧重量判断无超重`);
    }
    const billWeight = (box: ReviewOrder['boxes'][number]) => matchedPackages.get(box.id)?.chargeableWeightKg
      ?? (this.isFedExLine(rawData) && order.boxes.length === 1 ? order.finalChargeableWeightKg?.toString() : undefined);
    let weights: string[];
    if (order.service.measurementMethod === MeasurementMethod.PER_BOX) {
      const supplied = new Map(boxes.map((box) => [box.boxId, box.finalChargeableWeightKg]));
      if (supplied.size !== boxes.length) throw new BadRequestException('同一个箱号只能填写一次');
      const allowedBoxIds = new Set(order.boxes.map((box) => box.id));
      if ([...supplied.keys()].some((boxId) => !allowedBoxIds.has(boxId))) throw new BadRequestException('存在不属于该订单的箱号，不能保存最终收费重');
      for (const box of order.boxes) {
        if (supplied.has(box.id) && billWeight(box) != null && !new Prisma.Decimal(supplied.get(box.id)!).eq(billWeight(box)!)) throw new BadRequestException(`${box.boxNo}已有账单收费重，请刷新后按账单重量重算`);
      }
      const missing = order.boxes.filter((box) => !supplied.get(box.id) && !billWeight(box) && !box.finalChargeableWeightKg);
      if (missing.length) throw new BadRequestException(`按箱计价必须填写每箱最终收费重，缺少箱号：${missing.map((box) => box.boxNo).join('、')}`);
      weights = order.boxes.map((box) => new Prisma.Decimal(billWeight(box) ?? supplied.get(box.id) ?? box.finalChargeableWeightKg ?? 0).toString());
    } else {
      if (!order.finalChargeableWeightKg) throw new BadRequestException('按票计价必须先录入整票最终收费重');
      weights = [order.finalChargeableWeightKg.toString()];
    }
    if (!weights.length || weights.some((value) => new Prisma.Decimal(value).lte(0))) throw new BadRequestException('每个计费重量须大于 0 kg');
    const actualWeight = (box: ReviewOrder['boxes'][number]) => {
      const matched = matchedPackages.get(box.id);
      if (matched?.actualWeightKg != null) return matched.actualWeightKg;
      if (order.boxes.length === 1 && order.supplierActualWeightKg) return order.supplierActualWeightKg.toString();
      return box.weightKg.toString();
    };
    // Recalculation uses current configuration, dated at the original order timestamp.
    // The original order fee snapshots remain an audit record, not a pricing override.
    // FedEx freight uses the carrier's rated weight; package-level surcharge
    // measurements remain separate from shipment-level freight rounding.
    const systemQuote = await this.pricing.quote(order.customerId, order.serviceId, order.recipientCountryCode, weights, order.recipientPostcode, order.boxes.map((box, index) => ({ lengthCm: box.lengthCm.toString(), widthCm: box.widthCm.toString(), heightCm: box.heightCm.toString(), weightKg: actualWeight(box), trackingNumber: matchedPackages.get(box.id)?.trackingNumber,
      finalChargeableWeightKg: order.service.measurementMethod === MeasurementMethod.PER_BOX ? weights[index] : order.boxes.length === 1 ? weights[0] : Prisma.Decimal.max(billWeight(box) ?? 0, box.finalChargeableWeightKg ?? 0).toString() })), { asOf: asOfDate, useProvidedChargeableWeights: true, recalculateMeasurement: true, ...(this.isFedExLine(rawData) ? { freightWeightBasis: 'SUPPLIER_BILL' as const } : {}) });
    const quote = invoiceSettlement(systemQuote, rawData);
    if (quote.currency !== order.currency) throw new ConflictException('重算币种与订单币种不同，请核对成本表');
    return { weights, quote };
  }

  private saveRecalculation(
    tx: Prisma.TransactionClient,
    scope: { reconciliationId: string | null; orderId: string },
    asOfDate: Date,
    quote: { total: string; calculatedChargeableWeightsKg: string[] },
    createdById: string,
  ) {
    return tx.orderPriceRecalculation.create({
      data: {
        ...scope, asOfDate,
        calculatedAmount: quote.total, chargeableWeightsKg: quote.calculatedChargeableWeightsKg,
        quoteSnapshot: JSON.parse(JSON.stringify(quote)) as Prisma.InputJsonValue, createdById,
      },
    });
  }

  async confirmReconciliation(reconciliationId: string, input: { finalReceivableAmount: string; confirmationNote?: string; expectedCalculatedAmount?: string; acknowledgeBaseCostAnomaly?: boolean }, confirmedById: string) {
    const finalAmount = new Prisma.Decimal(input.finalReceivableAmount);
    if (!finalAmount.isFinite() || finalAmount.lt(0) || finalAmount.decimalPlaces() > 2) throw new BadRequestException('最终应收必须为非负金额，最多两位小数');
    return this.prisma.$transaction(async (tx) => {
      const reconciliation = await tx.orderReconciliation.findUnique({
        where: { id: reconciliationId },
        include: {
          order: { select: { ...reviewOrderSelect, customer: { include: { wallets: true } } } },
          sourceLine: { select: { rawData: true } },
          recalculations: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, quoteSnapshot: true, asOfDate: true }, take: 1 },
        },
      });
      if (!reconciliation) throw new NotFoundException('对账记录不存在');
      if (reconciliation.status !== ReconciliationStatus.PENDING_FINANCE_CONFIRMATION) throw new ConflictException('该对账记录已处理，不能重复确认');
      if (reconciliation.order.shipmentStatus === ShipmentStatus.CANCELLED || reconciliation.order.feeStatus === FeeStatus.REFUNDED) throw new ConflictException('已取消或已退款订单不能再次调整余额');
      if (reconciliation.order.currency !== reconciliation.currency) throw new ConflictException('订单与对账币种不一致，无法确认');
      const wallet = reconciliation.order.customer.wallets.find((item) => item.currency === reconciliation.currency);
      if (!wallet) throw new NotFoundException('客户对应币种的钱包不存在');

      let confirmedCalculation = reconciliation.recalculations[0];
      if (this.isFedExLine(reconciliation.sourceLine.rawData)) {
        const priced = await this.quoteReviewOrder(reconciliation.order, reconciliation.order.createdAt, [], reconciliation.sourceLine.rawData);
        if (input.expectedCalculatedAmount == null || !new Prisma.Decimal(input.expectedCalculatedAmount).eq(priced.quote.total)) throw new ConflictException('应收金额已更新，请刷新账单后重新确认');
        if (reconciliationChargeableWeight(priced.quote) == null) throw new ConflictException('缺少有效重算收费重，不能确认账单');
        if (!finalAmount.eq(priced.quote.total) && !input.confirmationNote?.trim()) throw new BadRequestException('手工调整最终应收时，请填写确认备注说明调整原因');
        const review = baseFreightReview(reconciliation.sourceLine.rawData, reconciliation.currency, priced.quote);
        if (review.anomaly && !input.acknowledgeBaseCostAnomaly) throw new ConflictException('基础运费存在异常，需会计明确确认后继续');
        confirmedCalculation = await this.saveRecalculation(tx, { orderId: reconciliation.orderId, reconciliationId },
          reconciliation.order.createdAt, priced.quote, confirmedById);
      }

      const difference = finalAmount.minus(reconciliation.prechargedAmount);
      const ledgerAmount = difference.greaterThan(0) ? difference.negated() : difference.abs();
      const balanceAfter = wallet.balance.plus(ledgerAmount);
      let settlementLedgerId: string | null = null;
      if (!difference.isZero()) {
        await tx.customerWallet.update({ where: { id: wallet.id }, data: { balance: balanceAfter, version: { increment: 1 } } });
        const settlementLedger = await tx.walletLedger.create({
          data: {
            ledgerNo: this.number('LED'),
            walletId: wallet.id,
            type: difference.greaterThan(0) ? WalletLedgerType.RECONCILIATION_DEBIT : WalletLedgerType.RECONCILIATION_REFUND,
            amount: ledgerAmount,
            balanceBefore: wallet.balance,
            balanceAfter,
            relatedOrderId: reconciliation.orderId,
            reason: difference.greaterThan(0) ? `订单 ${reconciliation.order.orderNo} 对账补扣` : `订单 ${reconciliation.order.orderNo} 对账退款`,
            operatorId: confirmedById,
          },
        });
        settlementLedgerId = settlementLedger.id;
        await this.balanceAlerts.evaluateInTransaction(tx, { customerId: reconciliation.order.customerId, customerNo: reconciliation.order.customer.customerNo, username: reconciliation.order.customer.username, walletId: wallet.id, currency: wallet.currency, balance: balanceAfter });
      }
      const balances = reconciliation.order.customer.wallets.map((item) => item.id === wallet.id ? balanceAfter : item.balance);
      if (reconciliation.order.customer.status !== CustomerStatus.FROZEN) {
        await tx.customer.update({ where: { id: reconciliation.order.customerId }, data: { status: balances.some((balance) => balance.lessThan(0)) ? CustomerStatus.ARREARS : CustomerStatus.NORMAL } });
      }
      await tx.order.update({
        where: { id: reconciliation.orderId },
        data: {
          finalReceivableAmount: finalAmount,
          feeStatus: FeeStatus.RECONCILED,
          feeLines: { create: { feeType: 'FINAL_RECEIVABLE', amount: finalAmount, currency: reconciliation.currency, isFinal: true, snapshot: {
            reconciliationId, confirmationNote: input.confirmationNote?.trim() || null, settlementLedgerId,
            ...(confirmedCalculation?.quoteSnapshot ? { settlementSnapshotVersion: 1, recalculationId: confirmedCalculation.id,
              asOfDate: confirmedCalculation.asOfDate.toISOString(), quoteSnapshot: confirmedCalculation.quoteSnapshot } : {}),
          } } },
        },
      });
      const updated = await tx.orderReconciliation.update({
        where: { id: reconciliationId },
        data: { status: ReconciliationStatus.CONFIRMED, finalAmount, differenceAmount: difference, confirmedById, confirmationNote: input.confirmationNote, confirmedAt: new Date() },
      });
      return { reconciliation: updated, differenceAmount: difference, walletBalance: balanceAfter };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async reopenReconciliation(reconciliationId: string, input: { reason: string; expectedConfirmedAt: string }, reopenedById: string) {
    const reason = input.reason?.trim();
    if (!reason || reason.length > 1000) throw new BadRequestException('请填写打回原因，最多 1000 字');
    const expectedConfirmedAt = new Date(input.expectedConfirmedAt);
    if (!Number.isFinite(expectedConfirmedAt.getTime())) throw new BadRequestException('缺少有效的原确认时间，请刷新账单');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const record = await tx.orderReconciliation.findUnique({ where: { id: reconciliationId }, include: {
          order: { include: { customer: { include: { wallets: true } }, feeLines: { where: { feeType: 'FINAL_RECEIVABLE', isFinal: true } } } },
        } });
        if (!record) throw new NotFoundException('对账记录不存在');
        if (record.status !== ReconciliationStatus.CONFIRMED) throw new ConflictException('只有已出账的账单可以打回重审，请刷新状态');
        if (!record.confirmedAt || record.confirmedAt.getTime() !== expectedConfirmedAt.getTime()) throw new ConflictException('账单确认记录已更新，请刷新后重试');
        const order = record.order;
        if (order.shipmentStatus === ShipmentStatus.CANCELLED || order.feeStatus === FeeStatus.REFUNDED) throw new ConflictException('已取消或已退款订单不能打回重审');
        if (order.feeStatus !== FeeStatus.RECONCILED || record.finalAmount == null || order.finalReceivableAmount == null || !order.finalReceivableAmount.eq(record.finalAmount) || order.currency !== record.currency) throw new ConflictException('订单结算状态或金额不一致，请先核实');
        const wallet = order.customer.wallets.find(item => item.currency === record.currency);
        if (!wallet) throw new NotFoundException('客户对应币种的钱包不存在');
        const adjustment = record.finalAmount.minus(record.prechargedAmount);
        if (record.differenceAmount == null || !record.differenceAmount.eq(adjustment)) throw new ConflictException('原结算差额不一致，请先核实');
        const finalLines = order.feeLines;
        if (finalLines.length !== 1 || !finalLines[0]!.amount.eq(record.finalAmount) || finalLines[0]!.currency !== record.currency) throw new ConflictException('原结算快照不一致，请先核实');
        const snapshot = finalLines[0]!.snapshot as { settlementLedgerId?: string | null } | null;
        const ledgers = await tx.walletLedger.findMany({ where: { walletId: wallet.id, relatedOrderId: order.id,
          type: { in: [WalletLedgerType.RECONCILIATION_DEBIT, WalletLedgerType.RECONCILIATION_REFUND, WalletLedgerType.REVERSAL] } } });
        const reversed = new Set(ledgers.filter(item => item.type === WalletLedgerType.REVERSAL).map(item => item.reversalOfId));
        const active = ledgers.filter(item => item.type !== WalletLedgerType.REVERSAL && !reversed.has(item.id));
        const original = active[0];
        const ledgerValid = adjustment.isZero() ? active.length === 0 : active.length === 1
          && original!.amount.eq(adjustment.negated())
          && original!.type === (adjustment.gt(0) ? WalletLedgerType.RECONCILIATION_DEBIT : WalletLedgerType.RECONCILIATION_REFUND)
          && (snapshot?.settlementLedgerId == null || snapshot.settlementLedgerId === original!.id);
        if (!ledgerValid) throw new ConflictException('原补扣或退款流水不一致，请先核实，未调整余额');
        const balanceAfter = wallet.balance.plus(adjustment);
        let reversalLedgerId: string | null = null;
        if (!adjustment.isZero()) {
          await tx.customerWallet.update({ where: { id: wallet.id }, data: { balance: balanceAfter, version: { increment: 1 } } });
          const reversal = await tx.walletLedger.create({ data: {
            ledgerNo: this.number('LED'), walletId: wallet.id, relatedOrderId: order.id,
            type: WalletLedgerType.REVERSAL, reversalOfId: original!.id, amount: adjustment,
            balanceBefore: wallet.balance, balanceAfter, operatorId: reopenedById,
            reason: `订单 ${order.orderNo} 对账打回重审：${reason}`,
          } });
          reversalLedgerId = reversal.id;
          await this.balanceAlerts.evaluateInTransaction(tx, { customerId: order.customerId, customerNo: order.customer.customerNo, username: order.customer.username, walletId: wallet.id, currency: wallet.currency, balance: balanceAfter });
        }
        if (order.customer.status !== CustomerStatus.FROZEN) {
          const balances = order.customer.wallets.map(item => item.id === wallet.id ? balanceAfter : item.balance);
          await tx.customer.update({ where: { id: order.customerId }, data: { status: balances.some(balance => balance.lt(0)) ? CustomerStatus.ARREARS : CustomerStatus.NORMAL } });
        }
        const reopenedAt = new Date();
        // Keep the original final snapshot and ledger as history; retire their current status atomically.
        await tx.orderFeeLine.update({ where: { id: finalLines[0]!.id }, data: { isFinal: false } });
        await tx.order.update({ where: { id: order.id }, data: { feeStatus: FeeStatus.RECONCILIATION_PENDING, finalReceivableAmount: null,
          feeLines: { create: { feeType: 'RECONCILIATION_REOPEN', amount: adjustment, currency: record.currency, snapshot: {
            version: 1, reconciliationId, reason, reopenedById, reopenedAt: reopenedAt.toISOString(),
            previousFinalAmount: record.finalAmount.toFixed(2), previousDifferenceAmount: adjustment.toFixed(2),
            previousConfirmedAt: record.confirmedAt.toISOString(), previousConfirmedById: record.confirmedById,
            previousConfirmationNote: record.confirmationNote, previousFinalFeeLineId: finalLines[0]!.id,
            settlementLedgerId: original?.id ?? null, reversalLedgerId,
          } } },
        } });
        const reconciliation = await tx.orderReconciliation.update({ where: { id: reconciliationId }, data: {
          status: ReconciliationStatus.PENDING_FINANCE_CONFIRMATION, finalAmount: null, differenceAmount: null,
          confirmedAt: null, confirmedById: null, confirmationNote: null,
        } });
        return { reconciliation, walletAdjustment: adjustment, walletBalance: balanceAfter };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2034', 'P2002'].includes(error.code)) throw new ConflictException('账单或余额已更新，请刷新后重试');
      throw error;
    }
  }

  private matchRow(row: ImportedRow, input: Pick<CreateImportInput, 'supplierId' | 'channelId' | 'currency'>, order: MatchOrder | undefined, fedex: boolean): Prisma.SupplierBillImportLineCreateWithoutBatchInput {
    const trackingNumber = row.trackingNumber?.trim() || undefined;
    const data = {
      lineNo: row.lineNo,
      trackingNumber,
      supplierActualWeightKg: row.supplierActualWeightKg,
      finalChargeableWeightKg: row.finalChargeableWeightKg,
      supplierFinalCost: row.supplierFinalCost,
      currency: row.currency,
      rawData: row.rawData as Prisma.InputJsonValue,
    };
    if (row.matchIssue) return { ...data, matchStatus: SupplierBillMatchStatus.UNMATCHED, matchMessage: row.matchIssue };
    if (!trackingNumber) return { ...data, matchStatus: SupplierBillMatchStatus.UNMATCHED, matchMessage: '账单行缺少运单号' };
    if (!order) return { ...data, matchStatus: SupplierBillMatchStatus.UNMATCHED, matchMessage: '未找到对应系统订单' };
    if (order.shipmentStatus === ShipmentStatus.CANCELLED || order.feeStatus === FeeStatus.REFUNDED) return { ...data, matchStatus: SupplierBillMatchStatus.UNMATCHED, matchMessage: '订单已取消或已退款' };
    if (order.carrierTrackingNumber !== trackingNumber) return { ...data, matchStatus: SupplierBillMatchStatus.UNMATCHED, matchMessage: '订单运单号已变更' };
    if (order.service.supplier.carrierId !== input.supplierId || (input.channelId && order.service.supplierId !== input.channelId) || (fedex && order.service.supplier.driverCode !== 'FEDEX_RELAY')) {
      return { ...data, matchStatus: SupplierBillMatchStatus.CHANNEL_MISMATCH, matchMessage: '运单所属承运商或供应商连接不一致' };
    }
    if (order.currency !== input.currency || (row.currency && row.currency !== input.currency)) return { ...data, matchStatus: SupplierBillMatchStatus.UNMATCHED, matchMessage: '账单与订单币种不一致' };
    if (order.reconciliation) return { ...data, matchStatus: SupplierBillMatchStatus.ALREADY_RECONCILING, matchMessage: '订单已有对账记录', order: { connect: { id: order.id } } };
    return { ...data, matchStatus: SupplierBillMatchStatus.MATCHED, matchMessage: '已匹配订单，待应用', order: { connect: { id: order.id } } };
  }

  private isFedExLine(rawData: unknown) {
    return (rawData as { source?: string } | null)?.source === 'fedex-xlsx';
  }

  private fedexBoxWeights(boxes: ReviewOrder['boxes'], line: { rawData: Prisma.JsonValue; finalChargeableWeightKg: Prisma.Decimal | null }) {
    if (!this.isFedExLine(line.rawData)) return [];
    const { packages } = line.rawData as { packages?: Array<{ trackingNumber: string; chargeableWeightKg: string | null }> };
    if (!Array.isArray(packages)) return [];
    if (boxes.length === 1 && !packages.length && line.finalChargeableWeightKg) {
      return [{ boxId: boxes[0]!.id, finalChargeableWeightKg: line.finalChargeableWeightKg.toString() }];
    }
    const byTracking = new Map(packages.map((item) => [item.trackingNumber, item.chargeableWeightKg]));
    const trackingNumbers = boxes.map((box) => box.carrierTrackingNumber ?? box.label?.trackingNumber);
    return boxes.flatMap((box, index) => {
      const tracking = trackingNumbers[index];
      const weight = tracking && byTracking.get(tracking);
      return weight && trackingNumbers.indexOf(tracking) === trackingNumbers.lastIndexOf(tracking)
        ? [{ boxId: box.id, finalChargeableWeightKg: weight }] : [];
    });
  }

  private compareSupplierCost(line: { rawData: Prisma.JsonValue; supplierFinalCost: Prisma.Decimal | null; currency: string | null } | undefined, quote: unknown) {
    const priced = quote as { currency?: string; supplierTotalCost?: string; supplierBaseFreight?: string; fuelFee?: string } | null;
    const breakdown = fedexFeeBreakdown(line?.rawData);
    const baseReview = baseFreightReview(line?.rawData, line?.currency, priced);
    const supplier = line && this.isFedExLine(line.rawData) ? line.supplierFinalCost : null;
    if (breakdown) {
      const base = priced?.supplierBaseFreight ?? null;
      return {
        baseReview, supplier: breakdown.total, system: null, systemCurrency: priced?.currency, difference: null,
        incomplete: true,
        message: breakdown.items.some((fee) => fee.category === 'UNKNOWN')
          ? '账单存在待分类费用，请核实原始费用名称后核对。'
          : breakdown.hasMissingAmounts ? '账单附加费存在未列金额，请会计核实。'
          : baseReview.anomaly ? baseReview.reason : '基础运费一致。',
        components: [
          {
            key: 'BASE', label: '基础运费（折后）', supplier: breakdown.baseFreight, system: base,
            difference: base != null && line?.currency === priced?.currency ? new Prisma.Decimal(breakdown.baseFreight).minus(base).toFixed(2) : null,
          },
          { key: 'FUEL', label: '燃油费', supplier: breakdown.fuel, system: priced?.fuelFee ?? null, difference: null },
          { key: 'SURCHARGE', label: '附加费', supplier: breakdown.surcharges, system: null, difference: null },
        ],
      };
    }
    const system = priced?.supplierTotalCost ?? null;
    return {
      baseReview, supplier: supplier?.toFixed(2) ?? null, system, systemCurrency: priced?.currency,
      difference: supplier && system != null && line?.currency === priced?.currency ? supplier.minus(system).toFixed(2) : null,
      incomplete: false, message: null, components: null,
    };
  }

  private number(prefix: string) {
    return `${prefix}-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${randomUUID().slice(0, 8).toUpperCase()}`;
  }
}
