import { UpsShipmentService } from './ups-shipment.service';
import { DpdShipmentService } from './dpd-shipment.service';
import { NextslsDpdShipmentService } from './nextsls-dpd-shipment.service';
import { NextslsDpdLabelService } from './nextsls-dpd-label.service';
import { UpsLabelService } from './ups-label.service';
import { ShipmentOperationsService } from './shipment-operations.service';
import { Module } from '@nestjs/common';
import { CustomerOrdersController } from './customer-orders.controller';
import { OrdersAdminController } from './orders-admin.controller';
import { FedexValidationService } from './fedex-validation.service';
import { OrdersService } from './orders.service';
import { PricingModule } from '../pricing/pricing.module';
import { BalanceAlertsModule } from '../balance-alerts/balance-alerts.module';
import { SettingsModule } from '../settings/settings.module';
import { ShipmentDispatchQueueService } from '../open-api/shipment-dispatch-queue.service';
import { ProductsModule } from '../products/products.module';
import { LabelPdfService } from './label-pdf.service';
import { TrackingModule } from '../tracking/tracking.module';
import { CancellationRefundService } from './cancellation-refund.service';

@Module({ imports: [PricingModule, BalanceAlertsModule, SettingsModule, ProductsModule, TrackingModule], controllers: [CustomerOrdersController, OrdersAdminController], providers: [CancellationRefundService, UpsShipmentService, DpdShipmentService, NextslsDpdShipmentService, NextslsDpdLabelService, UpsLabelService, ShipmentOperationsService, OrdersService, FedexValidationService, ShipmentDispatchQueueService, LabelPdfService], exports: [UpsShipmentService, DpdShipmentService, NextslsDpdShipmentService, UpsLabelService, ShipmentOperationsService, OrdersService, FedexValidationService, ShipmentDispatchQueueService, LabelPdfService] })
export class OrdersModule {}
