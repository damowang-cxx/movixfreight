import { BadRequestException } from '@nestjs/common';
import type { NextslsDpdProfile } from './nextsls-dpd.config';
import { nextslsReference } from './nextsls-dpd-reference';

export function buildNextslsDpdShipment(order: any, profile: NextslsDpdProfile) {
  const route = order.supplierRouteSnapshot as any;
  if (order.recipientCountryCode !== 'GB' || !['001', '002'].includes(route?.carrierServiceType)) throw new BadRequestException('新智慧 DPD 订单缺少英国服务代码快照');
  if (!order.boxes?.length) throw new BadRequestException('订单没有箱子');
  const sequence: string[] = route.packageOrder;
  if (!Array.isArray(sequence) || sequence.length !== order.boxes.length || new Set(sequence).size !== sequence.length) throw new BadRequestException('箱子顺序快照无效');
  const boxes = sequence.map(no => order.boxes.find((box: any) => box.boxNo === no));
  if (boxes.some(box => !box)) throw new BadRequestException('箱号与下单快照不一致');
  const address = (value: any) => ({ name: value.name, ...(value.company ? { company: value.company } : {}), ...(value.tel ? { tel: value.tel } : {}), ...(value.mobile ? { mobile: value.mobile } : {}), address_1: value.address1, ...(value.address2 ? { address_2: value.address2 } : {}), ...(value.address3 ? { address_3: value.address3 } : {}), city: value.city, ...(value.state ? { state: value.state } : {}), country: 'GB', postcode: value.postcode, ...(value.email ? { email: value.email } : {}) });
  const parcels = boxes.map((box: any) => ({ number: route.supplierBoxReferences?.find((entry: any) => entry.boxNo === box.boxNo)?.reference ?? box.boxNo, client_weight: Number(box.weightKg), client_length: Number(box.lengthCm), client_width: Number(box.widthCm), client_height: Number(box.heightCm), declarations: box.items.map((item: any) => ({ name_zh: item.chineseName?.trim(), name_en: item.englishName?.trim(), qty: item.quantity, ...(item.unitDeclaredValue ? { unit_value: Number(item.unitDeclaredValue) } : {}), ...(item.sku ? { sku: item.sku } : {}), ...(item.material ? { material: item.material } : {}), ...(item.harmonizedCode ? { hscode: item.harmonizedCode } : {}), ...(item.originCountryCode ? { origin: item.originCountryCode } : {}) })) }));
  if (parcels.some((box: any) => !box.declarations.length || box.declarations.some((item: any) => !item.name_zh || !item.name_en))) throw new BadRequestException('新智慧 DPD 每箱货品必须填写中英文品名');
  return { shipment: { service: route.carrierServiceType, client_reference: nextslsReference(order), parcel_count: boxes.length, from_address: address({ ...profile.shipper, tel: profile.shipper.telephone }), to_address: address({ name: order.recipientName, company: order.recipientCompany, tel: order.recipientPhone, mobile: order.recipientPhone, address1: order.recipientAddressLine1, address2: order.recipientAddressLine2, address3: order.recipientAddressLine3, city: order.recipientCity, state: order.recipientState, postcode: order.recipientPostcode }), parcels } };
}
