import { Module } from '@nestjs/common';
import { ConnectionsModule } from '../../connections/connections.module.js';
import { QuickBooksClient } from './quickbooks.client.js';

@Module({
  imports: [ConnectionsModule],
  providers: [QuickBooksClient],
  exports: [QuickBooksClient],
})
export class QuickBooksModule {}
