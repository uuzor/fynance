import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { OrgGuard, OrgId } from '../tenancy/org-context.js';
import { ThreadsService } from './threads.service.js';
@Controller('threads')
@UseGuards(OrgGuard)
export class ThreadsController {
  constructor(private readonly threads: ThreadsService) {}
  @Get()
  list(@OrgId() orgId: string) {
    return this.threads.list(orgId);
  }
  @Get(':id')
  get(@OrgId() orgId: string, @Param('id') id: string) {
    return this.threads.get(orgId, id);
  }

  @Post(':id/messages')
  send(@OrgId() orgId: string, @Param('id') id: string, @Body() body: unknown) {
    return this.threads.send(orgId, id, body);
  }
}
