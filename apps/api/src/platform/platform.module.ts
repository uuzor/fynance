import { Module } from '@nestjs/common';
import { AdminLeadsController } from './admin-leads.controller.js';
import { AdminLeadsService } from './admin-leads.service.js';
import { AdminTokenGuard } from './admin-token.guard.js';
import { BillingController } from './billing.controller.js';
import { BillingService } from './billing.service.js';
import { ClosePeriodsController } from './close-periods.controller.js';
import { ClosePeriodsService } from './close-periods.service.js';
import { ExportsController } from './exports.controller.js';
import { ExportsService } from './exports.service.js';
import { NotificationsController } from './notifications.controller.js';
import { PrivacyController } from './privacy.controller.js';
import { PrivacyService } from './privacy.service.js';
import { TeamController, TeamInviteController } from './team.controller.js';
import { TeamService } from './team.service.js';

@Module({
  controllers: [
    TeamController,
    TeamInviteController,
    BillingController,
    PrivacyController,
    ExportsController,
    NotificationsController,
    ClosePeriodsController,
    AdminLeadsController,
  ],
  providers: [
    TeamService,
    BillingService,
    PrivacyService,
    ExportsService,
    ClosePeriodsService,
    AdminLeadsService,
    AdminTokenGuard,
  ],
  exports: [ExportsService],
})
export class PlatformModule {}
