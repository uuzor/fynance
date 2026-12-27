import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module.js';
import { AttachmentsModule } from '../attachments/attachments.module.js';
import { ChannelsModule } from '../channels/channels.module.js';
import { ConnectionsModule } from '../connections/connections.module.js';
import { MatchingModule } from '../matching/matching.module.js';
import { QuickBooksModule } from '../providers/quickbooks/quickbooks.module.js';
import { MonthExportService } from './month-export.service.js';
import { QuickBooksReconciliationService } from './reconciliation.service.js';
import { ReconciliationController } from './reconciliation.controller.js';
import { WritebackController } from './writeback.controller.js';
import { WritebackService } from './writeback.service.js';

@Module({
  imports: [
    ConnectionsModule,
    QuickBooksModule,
    AttachmentsModule,
    ChannelsModule,
    MatchingModule,
    AlertsModule,
  ],
  controllers: [ReconciliationController, WritebackController],
  providers: [
    QuickBooksReconciliationService,
    WritebackService,
    MonthExportService,
  ],
  exports: [
    QuickBooksReconciliationService,
    WritebackService,
    MonthExportService,
  ],
})
export class AccountingModule {}
