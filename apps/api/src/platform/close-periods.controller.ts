import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ActorId, OrgGuard, OrgId, Roles } from '../tenancy/org-context.js';
import { ClosePeriodsService } from './close-periods.service.js';

@Controller('close-periods')
@UseGuards(OrgGuard)
@Roles('owner', 'office')
export class ClosePeriodsController {
  constructor(private readonly periods: ClosePeriodsService) {}

  @Get()
  list(@OrgId() orgId: string, @Query('type') type?: string) {
    return this.periods.list(orgId, type);
  }

  @Get('one')
  get(
    @OrgId() orgId: string,
    @Query('type') type = 'day',
    @Query('key') key = '',
  ) {
    return this.periods.get(orgId, type, key);
  }

  @Post()
  close(
    @OrgId() orgId: string,
    @ActorId() actorId: string | null,
    @Body() body: Parameters<ClosePeriodsService['close']>[2],
  ) {
    return this.periods.close(orgId, actorId, body);
  }

  @Post('reopen')
  reopen(
    @OrgId() orgId: string,
    @ActorId() actorId: string | null,
    @Body() body: Parameters<ClosePeriodsService['reopen']>[2],
  ) {
    return this.periods.reopen(orgId, actorId, body);
  }
}
