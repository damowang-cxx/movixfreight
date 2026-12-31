import { normalizeClientReference } from '../orders/client-reference';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../database/prisma.service';
import { OrdersService } from '../orders/orders.service';
import { PricingService } from '../pricing/pricing.service';
import type { OpenApiPrincipal } from './open-api-auth.guard';
import type { CreateOpenShipmentDto, OpenAddressDto, OpenShipmentDto } from './dto/create-open-shipment.dto';
import { UpsLabelService } from '../orders/ups-label.service';

const ENGLISH_COUNTRIES: Record<string, string> = {
  austria: 'AT', belgium: 'BE', bulgaria: 'BG', china: 'CN', croatia: 'HR', cyprus: 'CY', malta: 'MT', czechia: 'CZ', 'czech republic': 'CZ', denmark: 'DK', estonia: 'EE', finland: 'FI', france: 'FR', germany: 'DE', greece: 'GR', hungary: 'HU', ireland: 'IE', italy: 'IT', latvia: 'LV', lithuania: 'LT', luxembourg: 'LU', netherlands: 'NL', norway: 'NO', poland: 'PL', portugal: 'PT', romania: 'RO', slovakia: 'SK', slovenia: 'SI', spain: 'ES', sweden: 'SE', switzerland: 'CH', 'united kingdom': 'GB', uk: 'GB', england: 'GB', 'great britain': 'GB',
};

@Injectable()
export class OpenApiShipmentsService {
  constructor(private readonly prisma: PrismaService, private readonly orders: OrdersService, private readonly pricing: PricingService, private readonly upsLabels: UpsLabelService) {}

  async create(customer: OpenApiPrincipal, idempotencyKey: string | undefined, input: CreateOpenShipmentDto) {
    if (!idempotencyKey?.trim()) throw new BadRequestException('缺少 Idempotency-Key 请求头');
    if (idempotencyKey.length > 256) throw new BadRequestException('Idempotency-Key 不能超过 256 个字符');
    const keyHash = this.hash(idempotencyKey);
    const requestHash = this.hash(this.canonical(input));
    const existing = await this.prisma.openApiIdempotencyRecord.findUnique({ where: { customerId_idempotencyKeyHash: { customerId: customer.customerId, idempotencyKeyHash: keyHash } }, include: { order: { include: { dispatchJob: true } } } });
    if (existing) {
      if (existing.requestHash !== requestHash) throw new ConflictException('同一 Idempotency-Key 对应的请求内容不一致');
      return this.accepted(existing.order);
    }

    const normalized = await this.normalizeShipment(input.shipment);
    const service = await this.prisma.service.findFirst({
      where: {
        code: { equals: normalized.serviceCode, mode: 'insensitive' },
        enabled: true,
        supplier: { enabled: true, environment: 'PRODUCTION', carrier: { enabled: true } },
      },
      select: { id: true, supplierId: true },
    });
    if (!service) throw new NotFoundException('服务不存在、已停用或当前不可下单');

    const order = await this.orders.createForCustomer(customer.customerId, {
      idempotencyKey: `open-${customer.customerId}-${keyHash}`,
      supplierId: service.supplierId,
      recipientName: normalized.toAddress.name!,
      recipientCompany: normalized.toAddress.company,
      recipientPhone: normalized.recipientPhone,
      recipientCountryCode: normalized.destinationCountryCode,
      recipientPostcode: normalized.toAddress.postcode!,
      recipientCity: normalized.toAddress.city!,
      recipientState: normalized.recipientState,
      recipientAddress: normalized.recipientAddress.raw,
      estimatedChargeableKg: normalized.estimatedChargeableKg,
      clientReference: normalized.clientReference,
      taxWith: normalized.taxWith,
      taxNumber: normalized.taxNumber,
      deliveryWith: normalized.deliveryWith,
      exportWith: normalized.exportWith,
      importWith: normalized.importWith,
      shipmentAttrs: normalized.attrs,
      fromAddress: normalized.fromAddress,
      toAddress: normalized.toAddress,
      boxes: normalized.boxes,
    }, { requestedServiceId: service.id, openRequest: { idempotencyKeyHash: keyHash, requestHash } });

    const accepted = await this.prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: { dispatchJob: true } });
    return this.accepted(accepted);
  }

  async label(customer: OpenApiPrincipal, shipmentId: string) {
    const order = await this.loadOwned(customer.customerId, shipmentId, true);
    const status = this.labelStatus(order);
    const base = `/api/open/v1/shipments/${encodeURIComponent(order.orderNo)}/label`;
    const dispatch = this.orders.dispatchSummary(order as any, false);
    return { shipment: { shipment_id: order.orderNo, client_reference: order.clientReference, label_status: status, label_status_message: this.labelStatusMessage(status), dispatch, transfer_number: order.carrierTrackingNumber ? order.carrierTrackingNumber : null, label_count: order.labels.length, labels: order.shipmentStatus === 'GENERATED' ? order.labels.map((label) => ({ label_id: label.id, box_no: label.box?.boxNo ?? null, pdf_ready: label.contentType.toLowerCase().includes('pdf'), tracking_number: label.trackingNumber ?? order.carrierTrackingNumber, download_url: `${base}/download?label_id=${encodeURIComponent(label.id)}` })) : [], label_download_url: `${base}/download`, failure_reason: status === 'FAILED' || status === 'UNKNOWN' || dispatch.status === 'STALLED' ? dispatch.message : null } };
  }

  async labelFile(customer: OpenApiPrincipal, shipmentId: string, labelId?: string) {
    const order = await this.loadOwned(customer.customerId, shipmentId, true);
    if (this.labelStatus(order) !== 'READY' && order.shipmentStatus !== 'GENERATED') throw new ConflictException('面单尚未就绪');
    if (order.labels.length > 1 && !labelId) throw new ConflictException('该票订单包含多个面单，请从标签状态接口返回的 labels 中选择 label_id 下载');
    const label = labelId ? order.labels.find((item) => item.id === labelId) : order.labels[0];
    if (!label) throw new NotFoundException('面单不存在');
    return this.upsLabels.ensure(label);
  }

  private async loadOwned(customerId: string, shipmentId: string, includeLabels: boolean) {
    const order = await this.prisma.order.findFirst({ where: { customerId, orderNo: shipmentId }, include: { dispatchJob: true, labels: { select: { id: true, trackingNumber: true, contentType: true, content: true, sourceContent: true, box: { select: { boxNo: true } }, createdAt: true } } } });
    if (!order) throw new NotFoundException('运单不存在或无权访问');
    return order;
  }

  private async normalizeShipment(shipment: OpenShipmentDto) {
    const toAddress = this.cleanAddress(shipment.to_address);
    const recipientAddress = { raw: [toAddress.address_1, toAddress.address_2, toAddress.address_3].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim() };
    const recipientPhone = this.validateRecipient(toAddress);
    const destinationCountryCode = await this.destinationCountryCode(toAddress.country!);
    toAddress.country = destinationCountryCode;
    const fromAddress = shipment.from_address ? this.cleanAddress(shipment.from_address) : undefined;
    if (fromAddress?.country) fromAddress.country = await this.countryCode(fromAddress.country);
    if (shipment.parcel_count !== shipment.parcels.length) throw new BadRequestException('parcel_count 必须与 parcels 数量一致');
    if (!shipment.parcels.length) throw new BadRequestException('至少需要一个箱子');
    const boxes = await Promise.all(shipment.parcels.map(async (parcel, index) => {
      const parcelLabel = parcel.number?.trim() || `第 ${index + 1} 箱`;
      if (!parcel.declarations.length) throw new BadRequestException(`${parcelLabel} 至少需要一条申报明细`);
      const items = await Promise.all(parcel.declarations.map(async (item) => {
        return {
          chineseName: item.name_cn?.trim() || undefined, englishName: item.name_en?.trim() || undefined, material: item.material?.trim() || undefined,
          originCountryCode: item.origin_country ? await this.countryCode(item.origin_country) : undefined,
          harmonizedCode: item.hs_code?.trim() || undefined, quantity: item.quantity,
          unitDeclaredValue: item.unit_price === undefined ? undefined : item.unit_price.toFixed(2), declaredValueCurrency: shipment.declaration_currency,
          sku: item.sku?.trim() || undefined, itemWeightKg: item.weight === undefined ? undefined : String(item.weight),
          itemLengthCm: item.length === undefined ? undefined : String(item.length), itemWidthCm: item.width === undefined ? undefined : String(item.width), itemHeightCm: item.height === undefined ? undefined : String(item.height),
        };
      }));
      return { boxNo: parcel.number?.trim() || undefined, reference: parcel.reference?.trim() || undefined, weightKg: String(parcel.client_weight), lengthCm: String(parcel.client_length), widthCm: String(parcel.client_width), heightCm: String(parcel.client_height), items };
    }));
    const suppliedNumbers = boxes.map((box) => box.boxNo).filter((boxNo): boxNo is string => Boolean(boxNo)); if (new Set(suppliedNumbers).size !== suppliedNumbers.length) throw new BadRequestException('已填写的箱号不可重复');
    const taxWith = shipment.taxwith ?? 0; const taxNumber = shipment.tax_number?.trim() || undefined;
    if ((taxWith === 3 || taxWith === 4) && !taxNumber) throw new BadRequestException('taxwith 为 3 或 4 时必须填写 tax_number');
    return { serviceCode: shipment.service.trim(), clientReference: normalizeClientReference(shipment.client_reference), taxWith, taxNumber, deliveryWith: shipment.deliverywith ?? '', exportWith: shipment.exportwith ?? 0, importWith: shipment.importwith ?? 0, attrs: [...new Set(shipment.attrs ?? [])], toAddress, fromAddress, recipientAddress, recipientPhone, recipientState: toAddress.state_code || toAddress.state || undefined, destinationCountryCode, boxes, estimatedChargeableKg: boxes.reduce((sum, box) => sum + Number(box.weightKg), 0).toFixed(3) };
  }

  private cleanAddress(address: OpenAddressDto): OpenAddressDto & Record<string, unknown> {
    return Object.fromEntries(Object.entries(address)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value]));
  }
  private validateRecipient(address: OpenAddressDto) {
    const phone = address.mobile || address.tel;
    if (!address.name || !address.city || !address.country || !address.postcode || (!address.address_1 && !address.address_2 && !address.address_3) || !phone) {
      throw new BadRequestException('to_address 必须填写 name、city、country、postcode、至少一个地址字段，以及 tel 或 mobile');
    }
    return phone;
  }
  private async destinationCountryCode(value: string) { const normalized = value.trim(); const englishCode = ENGLISH_COUNTRIES[normalized.toLowerCase()]; return this.pricing.resolveDestinationCountry(englishCode ?? normalized); }
  private async countryCode(value: string) { const normalized = value.trim(); if (/^[A-Za-z]{2}$/.test(normalized)) return normalized.toUpperCase(); const countries = await this.pricing.countries(); const chinese = countries.find((country) => country.chineseName === normalized); if (chinese) return chinese.code; const english = ENGLISH_COUNTRIES[normalized.toLowerCase()]; if (english) return english; throw new BadRequestException(`无法识别国家：${value}`); }
  private labelStatus(order: { shipmentStatus: string; labels: unknown[]; dispatchJob?: { status: string; reasonCode?: string | null } | null }) { if (order.shipmentStatus === 'GENERATED' && order.dispatchJob?.reasonCode === 'LABEL_PROCESSING_FAILED') return 'FAILED'; if (order.shipmentStatus === 'GENERATED' && order.labels.length) return 'READY'; if (order.shipmentStatus === 'UNKNOWN' || order.dispatchJob?.status === 'UNKNOWN') return 'UNKNOWN'; if (order.shipmentStatus === 'FAILED' || order.dispatchJob?.status === 'FAILED' || order.dispatchJob?.status === 'BLOCKED') return 'FAILED'; return 'PENDING'; }
  private accepted(order: { orderNo: string; clientReference: string | null; dispatchJob?: unknown }) {
    const base = `/api/open/v1/shipments/${encodeURIComponent(order.orderNo)}/label`;
    const message = this.labelStatusMessage('PENDING');
    return { shipment: {
      shipment_id: order.orderNo, client_reference: order.clientReference, label_status: 'PENDING', label_status_message: message,
      dispatch: { status: 'PENDING', stage: 'QUEUED', message, reasonCode: 'QUEUED', retryAllowed: false },
      label_status_url: base, label_download_url: `${base}/download`,
    } };
  }
  private labelStatusMessage(status: 'PENDING' | 'READY' | 'FAILED' | 'UNKNOWN') {
    return { PENDING: '订单已受理，正在等待面单生成', READY: '面单已生成，可下载', FAILED: '面单生成失败，请查看失败原因', UNKNOWN: '面单生成结果未知，请联系客服核查' }[status];
  }
  private hash(value: string) { return createHash('sha256').update(value).digest('hex'); }
  private canonical(value: unknown): string { if (Array.isArray(value)) return `[${value.map((item) => this.canonical(item)).join(',')}]`; if (value && typeof value === 'object') return `{${Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right)).map(([key, item]) => `${JSON.stringify(key)}:${this.canonical(item)}`).join(',')}}`; return JSON.stringify(value); }
}
