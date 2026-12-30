import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { OrgGuard, OrgId, Roles } from '../tenancy/org-context.js';
import { BillingService, type UsageInput } from './billing.service.js';

@Controller('billing')
@UseGuards(OrgGuard)
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get()
  @Roles('owner', 'office')
  snapshot(@OrgId() orgId: string) {
    return this.billing.snapshot(orgId);
  }

  @Post('usage')
  @Roles('owner')
  recordUsage(@OrgId() orgId: string, @Body() body: UsageInput | undefined) {
    return this.billing.recordUsage(orgId, body);
  }
}
