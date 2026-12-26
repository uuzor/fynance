import { Controller, Get, UseGuards } from '@nestjs/common';
import { OrgGuard, OrgId } from '../tenancy/org-context.js';
import { WorkersService } from './workers.service.js';

@Controller('workers')
@UseGuards(OrgGuard)
export class WorkersController {
  constructor(private readonly workers: WorkersService) {}

  @Get()
  list(@OrgId() orgId: string) {
    return this.workers.list(orgId);
  }
}
