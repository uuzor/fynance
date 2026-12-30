import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { createObserveModule } from '@nestjs/observe';
import { AccountingModule } from './accounting/accounting.module.js';
import { AlertsModule } from './alerts/alerts.module.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AttachmentsModule } from './attachments/attachments.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ChannelsModule } from './channels/channels.module.js';
import { ChangeOrdersModule } from './change-orders/change-orders.module.js';
import { CostsModule } from './costs/costs.module.js';
import { DbModule } from './db/db.module.js';
import { JobsModule } from './jobs/jobs.module.js';
import { LeadsModule } from './leads/leads.module.js';
import { ObservabilityModule } from './observability/observability.module.js';
import { OnboardingModule } from './onboarding/onboarding.module.js';
import { PlatformModule } from './platform/platform.module.js';
import { RequestContextMiddleware } from './observability/request-context.middleware.js';
import { JobberModule } from './providers/jobber/jobber.module.js';
import { RateLimitMiddleware } from './security/rate-limit.middleware.js';
import { SecurityModule } from './security/security.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { ThreadsModule } from './threads/threads.module.js';
import { SyncModule } from './sync/sync.module.js';
import { TodayModule } from './today/today.module.js';
import { WebhooksModule } from './webhooks/webhooks.module.js';
import { WorkersModule } from './workers/workers.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DbModule,
    ObservabilityModule,
    SecurityModule,
    AuthModule,
    OnboardingModule,
    AlertsModule,
    ChannelsModule,
    ChangeOrdersModule,
    JobberModule,
    SyncModule,
    WebhooksModule,
    JobsModule,
    CostsModule,
    SettingsModule,
    WorkersModule,
    LeadsModule,
    PlatformModule,
    ThreadsModule,
    AttachmentsModule,
    AccountingModule,
    TodayModule,
    // Optional telemetry: stays inactive until OBSERVE_APP_KEY is set.
    ObserveModule.forRoot({
      appKey: process.env.OBSERVE_APP_KEY ?? 'YOUR_APP_KEY',
      appSecret: process.env.OBSERVE_APP_SECRET ?? 'YOUR_APP_SECRET',
      serviceId: 'api',
    }),
  ],
  controllers: [AppController],
  providers: [AppService, RequestContextMiddleware, RateLimitMiddleware],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestContextMiddleware, RateLimitMiddleware).forRoutes('*');
  }
}
