import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { NextslsDpdConfig } from '../connectors/nextsls-dpd.config';
import { NextslsDpdConnector, NextslsRequestError } from '../connectors/nextsls-dpd.connector';
import { buildNextslsDpdShipment } from '../connectors/nextsls-dpd.mapper';
import { NEXTSLS_DPD_DRIVER } from '../connectors/nextsls-dpd-routing';
import { CancellationRefundService, withCancellationTransaction } from './cancellation-refund.service';

@Injectable()
export class NextslsDpdShipmentService {
  constructor(private readonly prisma: PrismaService, private readonly config: NextslsDpdConfig, private readonly connector: NextslsDpdConnector, private readonly refunds: CancellationRefundService) {}
  async cancel(id: string, operatorId?: string) {
    const { order, profile } = await this.load(id);
    this.refunds.assertRefundable(order);
    const local = order.shipmentStatus === 'SUBMITTED' || order.shipmentStatus === 'FAILED';
    if (!local && order.shipmentStatus !== 'GENERATED') throw new ConflictException('已提交但未确认的运单不可自动作废，需人工核查');
    const claim = await this.prisma.order.updateMany({ where: { id, shipmentStatus: order.shipmentStatus }, data: { shipmentStatus: 'GENERATING' } });
    if (!claim.count) throw new ConflictException('订单状态已改变');
    let sent = false;
    try {
      const result = local ? null : await (async () => { sent = true; return this.connector.post(profile, 'void', { shipment: { client_reference: order.orderNo } }); })();
      if (result && !String(result.body?.data?.shipment?.shipment_id ?? '').trim()) throw new NextslsRequestError('作废响应缺少原运单号，结果待核查', result.status, result.body);
      await withCancellationTransaction(this.prisma, async tx => {
        await this.refunds.complete(tx, order, operatorId);
        await tx.shipmentDispatchJob.updateMany({ where: { orderId: id }, data: { status: 'COMPLETED', stage: 'CANCELLED', publicMessage: '订单已取消，预扣款已退回余额', completedAt: new Date() } });
        await tx.connectorCallLog.create({ data: { orderId: id, driverCode: NEXTSLS_DPD_DRIVER, operation: 'CANCEL_SHIPMENT', status: 'SUCCESS', httpStatus: result?.status, requestPayload: { path: local ? null : 'void', client_reference: order.orderNo, operatorId }, responsePayload: result ? { shipment_id: result.body.data.shipment.shipment_id } : { localOnly: true } } });
      });
      return { orderId: id, cancelled: true, supplierCancelled: !local, refunded: true };
    } catch (error) {
      const unknown = sent && (!(error instanceof NextslsRequestError) || error.status === null || Boolean((error as any).body?.data?.shipment?.shipment_id));
      await this.prisma.order.updateMany({ where: { id, shipmentStatus: 'GENERATING' }, data: { shipmentStatus: unknown ? 'UNKNOWN' : order.shipmentStatus } });
      await this.log(id, 'CANCEL_SHIPMENT', 'FAILED', error instanceof NextslsRequestError ? error.status : null, { path: 'void', client_reference: order.orderNo, operatorId }, error instanceof NextslsRequestError ? error.body : null, error);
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
    let sent = false; let accepted = false;
    try {
      await onStage?.('CREATING'); sent = true;
      const result = await this.connector.post(profile, 'create', payload);
      const shipmentId = String(result.body?.data?.shipment?.shipment_id ?? '').trim();
      if (!shipmentId) throw new NextslsRequestError('建单响应缺少 shipment_id，结果需人工核查', result.status, result.body);
      await this.log(id, 'CREATE_SHIPMENT', 'SUCCESS', result.status, { path: 'create', service: payload.shipment.service, client_reference: order.orderNo, parcel_count: order.boxes.length }, result.body);
      accepted = true;
      return this.pollLabels(id);
    } catch (error) {
      if (accepted) {
        await this.log(id, 'QUERY_SHIPMENT', 'FAILED', error instanceof NextslsRequestError ? error.status : null, { path: 'get_labels', client_reference: order.orderNo }, error instanceof NextslsRequestError ? error.body : null, error);
        return { orderId: id, labelCount: 0, pendingLabels: true };
      }
      if (sent && error instanceof NextslsRequestError && error.status === null) {
        try {
          const found = await this.connector.post(profile, 'get_info', { shipment: { client_reference: order.orderNo } });
          if (String(found.body?.data?.shipment?.shipment_id ?? '').trim()) {
            await this.log(id, 'QUERY_SHIPMENT', 'SUCCESS', found.status, { path: 'get_info', client_reference: order.orderNo }, found.body);
            try { return await this.pollLabels(id); } catch { return { orderId: id, labelCount: 0, pendingLabels: true }; }
          }
        } catch { /* The create outcome is unknown; never create again automatically. */ }
      }
      const uncertain = sent && (!(error instanceof NextslsRequestError) || error.status === null || Boolean((error as any).body?.data?.shipment?.shipment_id));
      await this.prisma.order.updateMany({ where: { id, shipmentStatus: 'GENERATING' }, data: { shipmentStatus: uncertain ? 'UNKNOWN' : 'FAILED' } });
      await this.log(id, 'CREATE_SHIPMENT', 'FAILED', error instanceof NextslsRequestError ? error.status : null, { path: 'create', service: payload.shipment.service, client_reference: order.orderNo, parcel_count: order.boxes.length }, error instanceof NextslsRequestError ? error.body : null, error);
      throw error;
    }
  }

  async pollLabels(id: string): Promise<{ orderId: string; labelCount: number; pendingLabels?: boolean }> {
    const { order, profile } = await this.load(id);
    if (order.shipmentStatus !== 'GENERATING') throw new ConflictException('订单不在等待面单状态');
    const result = await this.connector.post(profile, 'get_labels', { shipment: { client_reference: order.orderNo } });
    const shipment = result.body?.data?.shipment;
    const parcels = Array.isArray(shipment?.parcels) ? shipment.parcels : [];
    const tracking = String(shipment?.tracking_number || parcels[0]?.tracking_number || '').trim();
    if (String(shipment?.relabel ?? '0') === '1' || !tracking || parcels.length !== order.boxes.length || parcels.some((parcel: any) => !parcel.tracking_number || !parcel.label_url)) {
      await this.log(id, 'QUERY_SHIPMENT', 'SUCCESS', result.status, { path: 'get_labels', client_reference: order.orderNo }, { pending: true, shipment_id: shipment?.shipment_id, relabel: shipment?.relabel, parcelCount: parcels.length });
      return { orderId: id, labelCount: 0, pendingLabels: true };
    }
    const sequence: string[] = (order.supplierRouteSnapshot as any)?.packageOrder ?? [];
    if (sequence.length !== parcels.length) throw new ConflictException('面单件数与原订单不一致');
    const orderedBoxes = sequence.map(no => order.boxes.find(box => box.boxNo === no));
    if (orderedBoxes.some(box => !box)) throw new ConflictException('面单箱号与原订单不一致');
    const orderedParcels = order.boxes.length === 1 ? parcels : sequence.map(no => parcels.find((parcel: any) => parcel.ext_number === no));
    if (orderedParcels.some((parcel: any) => !parcel) || new Set(parcels.map((parcel: any) => parcel.ext_number)).size !== parcels.length) throw new ConflictException('渠道面单未回传唯一的原箱号，不能安全匹配多件面单');
    const pdfs = await Promise.all(orderedParcels.map((parcel: any) => this.connector.label(profile, parcel.label_url)));
    await this.prisma.$transaction(async tx => {
      const claim = await tx.order.updateMany({ where: { id, shipmentStatus: 'GENERATING' }, data: { shipmentStatus: 'GENERATED', carrierTrackingNumber: tracking } });
      if (claim.count !== 1) throw new ConflictException('订单面单状态已改变');
      for (let index = 0; index < orderedBoxes.length; index++) {
        const box = orderedBoxes[index]!; const parcel = orderedParcels[index]!;
        await tx.orderBox.update({ where: { id: box.id }, data: { carrierTrackingNumber: String(parcel.tracking_number) } });
        await tx.shipmentLabel.upsert({ where: { boxId: box.id }, update: { trackingNumber: String(parcel.tracking_number), contentType: 'application/pdf', content: new Uint8Array(pdfs[index]!) }, create: { orderId: id, boxId: box.id, trackingNumber: String(parcel.tracking_number), contentType: 'application/pdf', content: new Uint8Array(pdfs[index]!) } });
      }
      await tx.connectorCallLog.create({ data: { orderId: id, driverCode: NEXTSLS_DPD_DRIVER, operation: 'QUERY_SHIPMENT', status: 'SUCCESS', httpStatus: result.status, requestPayload: { path: 'get_labels', client_reference: order.orderNo }, responsePayload: { shipment_id: shipment.shipment_id, tracking_number: shipment.tracking_number, parcelCount: parcels.length } } });
    });
    return { orderId: id, labelCount: pdfs.length };
  }

  private log(orderId: string, operation: 'CREATE_SHIPMENT' | 'QUERY_SHIPMENT' | 'CANCEL_SHIPMENT', status: 'SUCCESS' | 'FAILED', httpStatus: number | null, requestPayload: object, response: any, error?: unknown) {
    const safeResponse = response === null || response === undefined ? Prisma.JsonNull : JSON.parse(JSON.stringify(response, (key, value) => /token|authorization|label|base64|filecontent/i.test(key) ? '[REDACTED]' : typeof value === 'string' && value.length > 1000 ? `${value.slice(0, 1000)}[TRUNCATED]` : value)) as Prisma.InputJsonValue;
    return this.prisma.connectorCallLog.create({ data: { orderId, driverCode: NEXTSLS_DPD_DRIVER, operation, status, httpStatus, requestPayload: requestPayload as Prisma.InputJsonValue, responsePayload: safeResponse, errorMessage: error instanceof Error ? error.message.slice(0, 500) : undefined } });
  }
}
