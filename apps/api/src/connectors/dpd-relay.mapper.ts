import { BadRequestException } from '@nestjs/common';
import { Prisma, type Order, type OrderBox, type OrderItemDeclaration } from '@prisma/client';
import type { DpdRelayProfile } from './dpd-relay.config';

type DpdOrder = Order & { boxes: Array<OrderBox & { items: OrderItemDeclaration[] }> };
const text = (value: unknown) => typeof value === 'string' ? value.trim() : String(value ?? '').trim();
const required = (value: unknown, name: string, limit: number) => {
  const result = text(value);
  if (!result || Array.from(result).length > limit) throw new BadRequestException(`DPD ${name} 缺失或超过 ${limit} 字符`);
  return result;
};

export function buildDpdShipment(order: DpdOrder, p: DpdRelayProfile) {
  if (order.recipientCountryCode !== 'GB' || order.boxes.length !== 1) throw new BadRequestException('DPD 英国本土首期仅支持 GB 一票一件');
  const box = order.boxes[0]!;
  const items = box.items;
  if (!items.length || items.some(item => !item.englishName || !item.quantity || !item.unitDeclaredValue || !item.declaredValueCurrency)) throw new BadRequestException('DPD 商品英文名、数量、单价和申报币种不能为空');
  const currencies = [...new Set(items.map(item => item.declaredValueCurrency))];
  if (currencies.length !== 1) throw new BadRequestException('DPD 一票货物只能使用一种申报币种');
  const value = items.reduce((sum, item) => sum.plus(new Prisma.Decimal(item.unitDeclaredValue!).mul(item.quantity!)), new Prisma.Decimal(0));
  const content = required(items.map(item => item.englishName).join(', '), '货物内容', 150);
  const recipientPhone = required(order.recipientPhone, '收件电话', 40);
  const productCode = required((order.supplierRouteSnapshot as any)?.carrierServiceType, '路由 ProductCode', 5);
  const address1 = required(order.recipientAddressLine1, '收件地址第一行', 30);
  const address2 = order.recipientAddressLine2 ? required(order.recipientAddressLine2, '收件地址第二行', 30) : '';
  if (order.recipientAddressLine3) throw new BadRequestException('DPD 收件地址最多两行');
  const shipperTel = required(p.shipper.telephone, '发件电话', 20).replace(/\D/g, '');
  const shipperMobile = (p.shipper.mobile || p.shipper.telephone).replace(/\D/g, '');
  return {
    UserID: p.userId, Password: p.password, CustomerCode: p.customerCode,
    CustomerRefNo: required(order.orderNo, '客户参考号', 30), OriginName: required(p.shipper.name, 'OriginName 发件公司名', 30), DestinationName: 'UNITED KINGDOM',
    ShipperName: required(p.shipper.name, '发件人名称', 40),
    ShipperAdd1: required(p.shipper.address1, '发件地址第一行', 30), ShipperCity: required(p.shipper.city, '发件城市', 30),
    ShipperPin: required(p.shipper.postcode, '发件邮编', 10), ShipperTelno: shipperTel,
    ShipperMobile: shipperMobile,
    ConsigneeName: required(order.recipientName, '收件人名称', 40), ConsigneeContact: required(order.recipientName, '收件联系人', 40),
    ConsigneeAdd1: address1, ...(address2 ? { ConsigneeAdd2: address2 } : {}), ConsigneeCity: required(order.recipientCity, '收件城市', 30),
    ConsigneePin: required(order.recipientPostcode, '收件邮编', 10),
    ConsigneeTelno: recipientPhone, ConsigneeMobile: recipientPhone,
    VendorName: p.vendorName, ServiceName: p.serviceName, ProductCode: productCode,
    Dox_Spx: 'SPX', Pieces: '1', Weight: box.weightKg.toFixed(3), Content: content,
    Currency: currencies[0], ShipmentValue: value.toFixed(2),
  };
}

export function dpdResponse(body: any) { return body?.Response && typeof body.Response === 'object' ? body.Response : body; }
export function dpdSuccess(body: any) { const response = dpdResponse(body); return response?.ResponseCode === 'RT01' && String(response?.ErrorCode) === '0' && String(response?.Status).toLowerCase() === 'success'; }
export function dpdRejection(body: any) {
  const errors = Array.isArray(body?.Response?.Error) ? body.Response.Error : [];
  const messages = errors.map((item: any) => String(item?.Description ?? item?.Message ?? '').trim()).filter(Boolean).slice(0, 5);
  const status = String(body?.Response?.Status ?? body?.Status ?? '').trim();
  const code = body?.ErrorCode ?? body?.Response?.ErrorCode;
  return { explicit: messages.length > 0 || (code !== undefined && String(code) !== '0') || /^(fail|failed|failure|error|rejected)$/i.test(status) || Boolean(String(body?.APIError ?? body?.Response?.APIError ?? '').trim()), messages };
}
export function dpdPdf(body: any): Buffer | null {
  const raw = typeof body?.Pdfdownload === 'string' ? body.Pdfdownload.trim().replace(/^data:application\/pdf;base64,/i, '').replace(/\s+/g, '') : '';
  if (!raw || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) return null;
  const bytes = Buffer.from(raw, 'base64');
  return bytes.subarray(0, 4).toString('ascii') === '%PDF' ? bytes : null;
}
// Pdfdownload 是 AJ Worldwide 运单；真正的 DPD 标签由 Label 字段返回。
export function dpdLabelPdf(body: any): Buffer | null {
  return dpdPdf({ Pdfdownload: dpdResponse(body)?.Label });
}
