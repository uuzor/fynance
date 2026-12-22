import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { createObserveModule } from '@nestjs/observe';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { ChannelsModule } from './channels/channels.module.js';
import { CostsModule } from './costs/costs.module.js';
import { DbModule } from './db/db.module.js';
import { JobsModule } from './jobs/jobs.module.js';
import { JobberModule } from './providers/jobber/jobber.module.js';
import { SyncModule } from './sync/sync.module.js';
import { WebhooksModule } from './webhooks/webhooks.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DbModule,
    ChannelsModule,
    JobberModule,
    SyncModule,
    WebhooksModule,
    JobsModule,
    CostsModule,
    // Optional telemetry: stays inactive until OBSERVE_APP_KEY is set.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'api',
    }),
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
