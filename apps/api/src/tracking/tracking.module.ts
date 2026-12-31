import { Module } from '@nestjs/common';
import { TrackingService } from './tracking.service';
import { TrackingWorker } from './tracking.worker';
import { AdminTrackingController, CustomerTrackingController } from './tracking.controller';
import { FedexTrackingConnector } from './fedex-tracking.connector';

@Module({ controllers: [AdminTrackingController, CustomerTrackingController], providers: [TrackingService, TrackingWorker, FedexTrackingConnector], exports: [TrackingService] })
export class TrackingModule {}
