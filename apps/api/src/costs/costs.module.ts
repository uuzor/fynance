import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import { AlertsModule } from '../alerts/alerts.module.js';
import { ChannelsModule } from '../channels/channels.module.js';
import { MatchingModule } from '../matching/matching.module.js';
import { CostActionsService } from './cost-actions.service.js';
import { CostsController } from './costs.controller.js';
import { CostsService } from './costs.service.js';

@Module({
  imports: [ChannelsModule, AlertsModule, MatchingModule, AccountingModule],
  controllers: [CostsController],
  providers: [CostsService, CostActionsService],
})
export class CostsModule {}
