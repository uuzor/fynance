import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { OrgGuard, OrgId, Roles } from '../tenancy/org-context.js';
import { ExportsService } from './exports.service.js';

@Controller('exports')
@UseGuards(OrgGuard)
@Roles('owner', 'office')
export class ExportsController {
  constructor(private readonly exports: ExportsService) {}

  @Get()
  list(@OrgId() orgId: string, @Query('status') status?: string) {
    return this.exports.list(orgId, status);
  }
}
