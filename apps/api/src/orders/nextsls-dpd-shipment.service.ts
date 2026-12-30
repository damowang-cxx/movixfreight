import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { NextslsDpdConfig } from '../connectors/nextsls-dpd.config';
import { NextslsDpdConnector, NextslsRequestError } from '../connectors/nextsls-dpd.connector';
import { buildNextslsDpdShipment } from '../connectors/nextsls-dpd.mapper';
import { NEXTSLS_DPD_DRIVER } from '../connectors/nextsls-dpd-routing';
import { CancellationRefundService, withCancellationTransaction } from './cancellation-refund.service';
import { nextslsIdentity, nextslsReference } from '../connectors/nextsls-dpd-reference';
import { connectorAuditValue } from '../connectors/connector-audit.service';
import { NextslsDpdLabelService } from './nextsls-dpd-label.service';

@Injectable()
export class NextslsDpdShipmentService {
  constructor(private readonly prisma: PrismaService, private readonly config: NextslsDpdConfig, private readonly connector: NextslsDpdConnector, private readonly refunds: CancellationRefundService, private readonly labels: NextslsDpdLabelService) {}
  async cancel(id: string, operatorId?: string) {
    const { order, profile } = await this.load(id);
    this.refunds.assertRefundable(order);
    const receipt = order.supplierRouteSnapshot as any;
    const local = order.shipmentStatus === 'SUBMITTED' || order.shipmentStatus === 'FAILED' && !receipt?.supplierAccepted;
    if (!local && !['GENERATED', 'FAILED'].includes(order.shipmentStatus)) throw new ConflictException('已提交但未确认的运单不可自动作废，需人工核查');
    const claim = await this.prisma.order.updateMany({ where: { id, shipmentStatus: order.shipmentStatus }, data: { shipmentStatus: 'GENERATING' } });
    if (!claim.count) throw new ConflictException('订单状态已改变');
    let sent = false;
    try {
      const result = local ? null : await (async () => {
        const info = await this.connector.post(profile, 'get_info', { shipment: nextslsIdentity(order) }, { orderId: id });
        if (info.body?.data?.shipment?.status === 'cancelled') return info;
        sent = true;
        return this.connector.post(profile, 'void', { shipment: nextslsIdentity(order) }, { orderId: id });
      })();
      if (result && !String(result.body?.data?.shipment?.shipment_id ?? '').trim()) throw new NextslsRequestError('作废响应缺少原运单号，结果待核查', result.status, result.body);
      await withCancellationTransaction(this.prisma, async tx => {
        await this.refunds.complete(tx, order, operatorId);
        await tx.shipmentDispatchJob.updateMany({ where: { orderId: id }, data: { status: 'COMPLETED', stage: 'CANCELLED', publicMessage: '订单已取消，预扣款已退回余额', completedAt: new Date() } });
        await tx.connectorCallLog.create({ data: { orderId: id, driverCode: NEXTSLS_DPD_DRIVER, operation: 'CANCEL_SHIPMENT', status: 'SUCCESS', httpStatus: result?.status, requestPayload: { path: local ? null : 'void', ...nextslsIdentity(order), operatorId }, responsePayload: result ? { shipment_id: result.body.data.shipment.shipment_id } : { localOnly: true } } });
      });
      return { orderId: id, cancelled: true, supplierCancelled: !local, refunded: true };
    } catch (error) {
      const unknown = sent && (!(error instanceof NextslsRequestError) || error.status === null || Boolean((error as any).body?.data?.shipment?.shipment_id));
      await this.prisma.order.updateMany({ where: { id, shipmentStatus: 'GENERATING' }, data: { shipmentStatus: unknown ? 'UNKNOWN' : order.shipmentStatus } });
      await this.log(id, 'CANCEL_SHIPMENT', 'FAILED', error instanceof NextslsRequestError ? error.status : null, { path: 'void', ...nextslsIdentity(order), operatorId }, error instanceof NextslsRequestError ? error.body : null, error);
      throw error;
    }
  }

  private async load(id: string) {
    const order = await this.prisma.order.findUnique({ where: { id }, include: { service: { include: { supplier: true } }, boxes: { include: { items: true } } } });
    if (!order) throw new NotFoundException('订单不存在');
    const snapshot = order.supplierRouteSnapshot as any; const supplier = order.service.supplier;
    if (snapshot?.driverCode !== NEXTSLS_DPD_DRIVER || supplier.driverCode !== NEXTSLS_DPD_DRIVER || snapshot.supplierId !== supplier.id || snapshot.supplierCode !== supplier.code || snapshot.environment !== supplier.environment) throw new ConflictException('新智慧 DPD 原供应商连接或环境已改变');
    const profile = this.config.connection(supplier.code, supplier.environment);
    if (snapshot.accountFingerprint !== this.config.accountFingerprint(profile)) throw new ConflictException('新智慧 DPD 账号或发件地址已改变，请核查');
    return { order, profile };
  }

  async create(id: string, onStage?: (stage: 'VALIDATING' | 'CREATING') => Promise<void>) {
    const { order, profile } = await this.load(id);
    if (!order.service.enabled || !order.service.supplier.enabled || order.shipmentStatus !== 'SUBMITTED') throw new ConflictException('订单不可重复创建');
    const payload = buildNextslsDpdShipment(order, profile);
    await onStage?.('VALIDATING');
    const claim = await this.prisma.order.updateMany({ where: { id, shipmentStatus: 'SUBMITTED' }, data: { shipmentStatus: 'GENERATING' } });
    if (claim.count !== 1) throw new ConflictException('订单正在创建');
    let sent = false;
    try {
      await onStage?.('CREATING'); sent = true;
      const result = await this.connector.post(profile, 'create', payload, { orderId: id });
      const shipmentId = String(result.body?.data?.shipment?.shipment_id ?? '').trim();
      if (!shipmentId) throw new NextslsRequestError('未知错误：供应商受理响应缺少 shipment_id，请核查原单', result.status, result.body);
      await this.saveReceipt(order, shipmentId);
      await this.log(id, 'CREATE_SHIPMENT', 'SUCCESS', result.status, { path: 'create', payload }, result.body);
    } catch (error) {
      const reportedId = error instanceof NextslsRequestError ? String((error.body as any)?.data?.shipment?.shipment_id ?? '').trim() : '';
      if (reportedId) await this.saveReceipt(order, reportedId);
      if (sent && (!(error instanceof NextslsRequestError) || !error.businessRejected)) {
        let found: any;
        try {
          const result = await this.connector.post(profile, 'get_info', { shipment: { client_reference: nextslsReference(order) } }, { orderId: id });
          found = result.body?.data?.shipment;
        } catch { /* Keep the original uncertain creation result. */ }
        if (String(found?.shipment_id ?? '').trim()) {
          await this.saveReceipt(order, String(found.shipment_id));
          if (found.status === 'cancelled') {
            const cancelled = new NextslsRequestError('供应商订单已取消，未返回取消原因', 200, { status: 1, data: { shipment: found } });
            await this.recordFailure(id, cancelled);
            throw cancelled;
          }
          return this.pollLabels(id);
        }
      }
      await this.recordFailure(id, error);
      await this.log(id, 'CREATE_SHIPMENT', 'FAILED', error instanceof NextslsRequestError ? error.status : null, { path: 'create', payload }, error instanceof NextslsRequestError ? error.body : null, error);
      throw error;
    }
    return this.pollLabels(id);
  }

  private async saveReceipt(order: { id: string; supplierRouteSnapshot: unknown }, shipmentId?: string) {
    const snapshot = { ...(order.supplierRouteSnapshot as any), ...(shipmentId ? { supplierShipmentId: shipmentId } : {}), supplierAccepted: true };
    await this.prisma.order.update({ where: { id: order.id }, data: { supplierRouteSnapshot: snapshot } });
    order.supplierRouteSnapshot = snapshot;
  }

  private async recordFailure(id: string, error: unknown) {
    const rejected = error instanceof NextslsRequestError && error.businessRejected;
    const local = error instanceof NextslsRequestError && error.phase !== 'API';
    await this.prisma.order.updateMany({ where: { id, shipmentStatus: 'GENERATING' }, data: { shipmentStatus: rejected || local ? 'FAILED' : 'UNKNOWN' } });
  }

  async pollLabels(id: string): Promise<{ orderId: string; labelCount: number; pendingLabels?: boolean }> {
    const { order, profile } = await this.load(id);
    if (order.shipmentStatus !== 'GENERATING') throw new ConflictException('订单不在等待面单状态');
    let httpStatus: number | null = null;
    let responseBody: unknown = null;
    try {
      // Existing LABEL_WAIT orders may predate durable receipt snapshots.
      if (!(order.supplierRouteSnapshot as any)?.supplierAccepted) await this.saveReceipt(order);
      const result = await this.connector.post(profile, 'get_labels', { shipment: nextslsIdentity(order) }, { orderId: id });
      httpStatus = result.status; responseBody = result.body;
      const shipment = result.body?.data?.shipment;
      if (!shipment || typeof shipment !== 'object' || Array.isArray(shipment)) throw new NextslsRequestError('未知错误：供应商面单响应缺少 shipment 对象', result.status, result.body);
      if (shipment.status === 'cancelled') throw new NextslsRequestError('供应商订单已取消，未返回取消原因', result.status, result.body);
      const expectedId = (order.supplierRouteSnapshot as any)?.supplierShipmentId;
      if (expectedId && shipment.shipment_id && String(shipment.shipment_id) !== String(expectedId)) throw new NextslsRequestError('未知错误：供应商返回的运单号与原单不一致', result.status, result.body);
      if (shipment?.shipment_id && !(order.supplierRouteSnapshot as any)?.supplierShipmentId) await this.saveReceipt(order, String(shipment.shipment_id));
      const parcels = Array.isArray(shipment?.parcels) ? shipment.parcels : [];
      const tracking = String(shipment?.tracking_number || parcels[0]?.tracking_number || '').trim();
      if (String(shipment?.relabel ?? '0') === '1' || !tracking || parcels.length !== order.boxes.length || parcels.some((parcel: any) => !parcel.tracking_number || !parcel.label_url)) {
        await this.log(id, 'QUERY_SHIPMENT', 'SUCCESS', result.status, { path: 'get_labels', ...nextslsIdentity(order) }, { pending: true, shipment_id: shipment?.shipment_id, relabel: shipment?.relabel, parcelCount: parcels.length });
        return { orderId: id, labelCount: 0, pendingLabels: true };
      }
      const sequence: string[] = (order.supplierRouteSnapshot as any)?.packageOrder ?? [];
      if (sequence.length !== parcels.length) throw new ConflictException('面单件数与原订单不一致');
      const orderedBoxes = sequence.map(no => order.boxes.find(box => box.boxNo === no));
      if (orderedBoxes.some(box => !box)) throw new ConflictException('面单箱号与原订单不一致');
      const orderedParcels = order.boxes.length === 1 ? parcels : sequence.map(no => parcels.find((parcel: any) => parcel.ext_number === ((order.supplierRouteSnapshot as any)?.supplierBoxReferences?.find((entry: any) => entry.boxNo === no)?.reference ?? no)));
      if (orderedParcels.some((parcel: any) => !parcel) || new Set(parcels.map((parcel: any) => parcel.ext_number)).size !== parcels.length) throw new ConflictException('渠道面单未回传唯一的原箱号，不能安全匹配多件面单');
      // Process sequentially to bound PDF subprocess memory on multi-piece orders.
      // Only sanitized bytes enter ShipmentLabel; all customer download paths reuse them.
      const pdfs: Buffer[] = [];
      for (const parcel of orderedParcels) {
        const source = await this.connector.label(profile, parcel.label_url, { orderId: id });
        pdfs.push(await this.labels.sanitize(source));
      }
      await this.prisma.$transaction(async tx => {
        const claim = await tx.order.updateMany({ where: { id, shipmentStatus: 'GENERATING' }, data: { shipmentStatus: 'GENERATED', carrierTrackingNumber: tracking } });
        if (claim.count !== 1) throw new ConflictException('订单面单状态已改变');
        for (let index = 0; index < orderedBoxes.length; index++) {
          const box = orderedBoxes[index]!; const parcel = orderedParcels[index]!;
          await tx.orderBox.update({ where: { id: box.id }, data: { carrierTrackingNumber: String(parcel.tracking_number) } });
          await tx.shipmentLabel.upsert({ where: { boxId: box.id }, update: { trackingNumber: String(parcel.tracking_number), contentType: 'application/pdf', content: new Uint8Array(pdfs[index]!) }, create: { orderId: id, boxId: box.id, trackingNumber: String(parcel.tracking_number), contentType: 'application/pdf', content: new Uint8Array(pdfs[index]!) } });
        }
        await tx.connectorCallLog.create({ data: { orderId: id, driverCode: NEXTSLS_DPD_DRIVER, operation: 'QUERY_SHIPMENT', status: 'SUCCESS', httpStatus: result.status, requestPayload: { path: 'get_labels', ...nextslsIdentity(order) }, responsePayload: { shipment_id: shipment.shipment_id, tracking_number: shipment.tracking_number, parcelCount: parcels.length } } });
      });
      return { orderId: id, labelCount: pdfs.length };
    } catch (error) {
      await this.recordFailure(id, error);
      await this.log(id, 'QUERY_SHIPMENT', 'FAILED', error instanceof NextslsRequestError ? error.status ?? httpStatus : httpStatus, { path: 'get_labels', ...nextslsIdentity(order) }, error instanceof NextslsRequestError ? error.body ?? responseBody : responseBody, error);
      throw error;
    }
  }

  private log(orderId: string, operation: 'CREATE_SHIPMENT' | 'QUERY_SHIPMENT' | 'CANCEL_SHIPMENT', status: 'SUCCESS' | 'FAILED', httpStatus: number | null, requestPayload: object, response: any, error?: unknown) {
    return this.prisma.connectorCallLog.create({ data: { orderId, driverCode: NEXTSLS_DPD_DRIVER, operation, status, httpStatus, requestPayload: connectorAuditValue(requestPayload), responsePayload: response == null ? Prisma.JsonNull : connectorAuditValue(response), errorMessage: error instanceof Error ? error.message.slice(0, 2000) : undefined } });
  }
}
