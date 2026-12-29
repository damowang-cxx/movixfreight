import { UpsOfficialConfig } from './ups-official.config';
import { UpsOfficialConnector } from './ups-official.connector';
import { Global, Module } from '@nestjs/common';
import { FedexRelayConfig } from './fedex-relay.config';
import { FedexRelayConnector } from './fedex-relay.connector';
import { FedexRelayMapper } from './fedex-relay.mapper';
import { SettingsModule } from '../settings/settings.module';
import { DpdRelayConfig } from './dpd-relay.config';
import { DpdRelayConnector } from './dpd-relay.connector';
import { NextslsDpdConfig } from './nextsls-dpd.config';
import { NextslsDpdConnector } from './nextsls-dpd.connector';
import { ConnectorAuditService } from './connector-audit.service';

@Global()
@Module({ imports: [SettingsModule], providers: [ConnectorAuditService, UpsOfficialConfig, UpsOfficialConnector, FedexRelayConfig, FedexRelayConnector, FedexRelayMapper, DpdRelayConfig, DpdRelayConnector, NextslsDpdConfig, NextslsDpdConnector], exports: [ConnectorAuditService, UpsOfficialConfig, UpsOfficialConnector, FedexRelayConfig, FedexRelayConnector, FedexRelayMapper, DpdRelayConfig, DpdRelayConnector, NextslsDpdConfig, NextslsDpdConnector] })
export class ConnectorsModule {}
