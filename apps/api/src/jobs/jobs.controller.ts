import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { OrgGuard, OrgId, Roles } from '../tenancy/org-context.js';
import { JobsService } from './jobs.service.js';

@Controller('jobs')
@UseGuards(OrgGuard)
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Post()
  @Roles('owner', 'office')
  create(@OrgId() orgId: string, @Body() body: unknown) {
    return this.jobs.create(orgId, body);
  }

  @Get()
  list(
    @OrgId() orgId: string,
    @Query('status') status?: string,
    @Query('review') review?: string,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.jobs.list(orgId, {
      status,
      review,
      q,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get('owner-flags')
  ownerFlags(@OrgId() orgId: string) {
    return this.jobs.listOwnerFlags(orgId);
  }

  @Get(':id')
  detail(@OrgId() orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.detail(orgId, id);
  }

  @Post(':id/flags')
  addOwnerFlag(
    @OrgId() orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.jobs.addOwnerFlag(orgId, id, body);
  }

  @Patch(':id')
  updateLabels(
    @OrgId() orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.jobs.updateLabels(orgId, id, body);
  }
}
