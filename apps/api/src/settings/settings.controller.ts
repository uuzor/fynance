import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { OrgGuard, OrgId, Roles } from '../tenancy/org-context.js';
import { SettingsService } from './settings.service.js';

@Controller('settings')
@UseGuards(OrgGuard)
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  get(@OrgId() orgId: string) {
    return this.settings.get(orgId);
  }

  @Patch()
  @Roles('owner')
  update(@OrgId() orgId: string, @Body() body: unknown) {
    return this.settings.update(orgId, body);
  }
}
