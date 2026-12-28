import { Controller, Get, UseGuards } from '@nestjs/common';
import { OrgGuard, OrgId } from '../tenancy/org-context.js';
import { TodayService } from './today.service.js';

@Controller('today')
@UseGuards(OrgGuard)
export class TodayController {
  constructor(private readonly today: TodayService) {}

  @Get('floor')
  floor(@OrgId() orgId: string) {
    return this.today.floor(orgId);
  }
}
