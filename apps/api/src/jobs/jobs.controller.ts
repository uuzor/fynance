import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { OrgGuard, OrgId } from '../tenancy/org-context.js';
import { JobsService } from './jobs.service.js';

@Controller('jobs')
@UseGuards(OrgGuard)
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Get()
  list(
    @OrgId() orgId: string,
    @Query('status') status?: string,
    @Query('review') review?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.jobs.list(orgId, {
      status,
      review,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get(':id')
  detail(@OrgId() orgId: string, @Param('id') id: string) {
    return this.jobs.detail(orgId, id);
  }
}
