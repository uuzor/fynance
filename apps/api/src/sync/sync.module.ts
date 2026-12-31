import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import { AlertsModule } from '../alerts/alerts.module.js';
import { ConnectionsModule } from '../connections/connections.module.js';
import { MatchingModule } from '../matching/matching.module.js';
import { JobberModule } from '../providers/jobber/jobber.module.js';
import { JobberJobSyncService } from './jobber-jobs.service.js';
import { SyncController } from './sync.controller.js';
import { SyncService } from './sync.service.js';

@Module({
  imports: [JobberModule, ConnectionsModule, MatchingModule, AlertsModule, AccountingModule],
  controllers: [SyncController],
  providers: [SyncService, JobberJobSyncService],
  exports: [SyncService, JobberJobSyncService],
})
export class SyncModule {}
