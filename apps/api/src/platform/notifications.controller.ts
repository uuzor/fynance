import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ConvexService } from '../db/convex.service.js';
import { OrgGuard, OrgId, Roles } from '../tenancy/org-context.js';

@Controller('notifications')
@UseGuards(OrgGuard)
@Roles('owner', 'office')
export class NotificationsController {
  constructor(private readonly convex: ConvexService) {}

  @Get('deliveries')
  deliveries(@OrgId() orgId: string, @Query('status') status?: string) {
    return this.convex.query('notifications:list', {
      orgId,
      status: status ?? null,
      limit: 100,
    });
  }
}
