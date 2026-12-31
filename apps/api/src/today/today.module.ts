import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import { ConnectionsModule } from '../connections/connections.module.js';
import { TodayController } from './today.controller.js';
import { TodayService } from './today.service.js';

@Module({
  imports: [AccountingModule, ConnectionsModule],
  controllers: [TodayController],
  providers: [TodayService],
})
export class TodayModule {}
