import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { OrgGuard, OrgId, Roles } from '../tenancy/org-context.js';
import { WorkersService, type InviteWorkerInput } from './workers.service.js';

@Controller('workers')
@UseGuards(OrgGuard)
export class WorkersController {
  constructor(private readonly workers: WorkersService) {}

  @Get()
  list(@OrgId() orgId: string) {
    return this.workers.list(orgId);
  }

  @Post()
  @Roles('owner', 'office')
  invite(@OrgId() orgId: string, @Body() body: InviteWorkerInput | undefined) {
    return this.workers.invite(orgId, body);
  }

  @Post(':id/invite')
  @HttpCode(200)
  @Roles('owner', 'office')
  resend(
    @OrgId() orgId: string,
    @Param('id') workerId: string,
    @Body() body: { channel?: unknown } | undefined,
  ) {
    return this.workers.resendInvite(orgId, workerId, body?.channel);
  }
}
