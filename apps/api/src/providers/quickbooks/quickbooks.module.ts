import { Module } from '@nestjs/common';
import { ConnectionsModule } from '../../connections/connections.module.js';
import { QuickBooksClient } from './quickbooks.client.js';
import { QuickBooksOAuthController } from './quickbooks-oauth.controller.js';

@Module({
  imports: [ConnectionsModule],
  controllers: [QuickBooksOAuthController],
  providers: [QuickBooksClient],
  exports: [QuickBooksClient],
})
export class QuickBooksModule {}
