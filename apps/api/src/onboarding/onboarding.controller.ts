import { Body, Controller, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { OrgGuard, OrgId, Roles } from '../tenancy/org-context.js';
import { OnboardingService } from './onboarding.service.js';

@Controller('onboarding')
@UseGuards(OrgGuard)
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get()
  get(@OrgId() orgId: string) {
    return this.onboarding.get(orgId);
  }

  @Patch('company')
  @Roles('owner')
  saveCompany(@OrgId() orgId: string, @Body() body: unknown) {
    return this.onboarding.saveCompany(orgId, body);
  }

  @Post('steps/whatsapp/connect')
  @HttpCode(200)
  @Roles('owner')
  connectWhatsApp(@OrgId() orgId: string, @Body() body: unknown) {
    return this.onboarding.connectWhatsApp(orgId, body);
  }

  @Post('steps/:step/skip')
  @HttpCode(200)
  @Roles('owner')
  skip(@OrgId() orgId: string, @Param('step') step: string) {
    return this.onboarding.skipStep(orgId, step);
  }

  @Post('complete')
  @HttpCode(200)
  @Roles('owner')
  complete(@OrgId() orgId: string) {
    return this.onboarding.complete(orgId);
  }
}
