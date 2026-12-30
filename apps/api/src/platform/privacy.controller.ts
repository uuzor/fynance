import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { OrgGuard, OrgId, Roles } from '../tenancy/org-context.js';
import { PrivacyService } from './privacy.service.js';

@Controller('privacy')
@UseGuards(OrgGuard)
@Roles('owner')
export class PrivacyController {
  constructor(private readonly privacy: PrivacyService) {}

  @Get('consents')
  consents(
    @OrgId() orgId: string,
    @Query('subjectType') subjectType?: string,
    @Query('subjectId') subjectId?: string,
  ) {
    return this.privacy.consents(orgId, subjectType, subjectId);
  }

  @Post('consents')
  recordConsent(@OrgId() orgId: string, @Body() body: Parameters<PrivacyService['recordConsent']>[1]) {
    return this.privacy.recordConsent(orgId, body);
  }

  @Get('requests')
  requests(@OrgId() orgId: string, @Query('status') status?: string) {
    return this.privacy.requests(orgId, status);
  }

  @Post('requests')
  createRequest(@OrgId() orgId: string, @Body() body: Parameters<PrivacyService['createRequest']>[1]) {
    return this.privacy.createRequest(orgId, body);
  }

  @Patch('requests/:id')
  updateRequest(
    @OrgId() orgId: string,
    @Param('id') id: string,
    @Body() body: Parameters<PrivacyService['updateRequest']>[2],
  ) {
    return this.privacy.updateRequest(orgId, id, body);
  }
}
