import { Controller, Get, UseGuards } from '@nestjs/common';
import { OrgGuard, OrgId } from '../tenancy/org-context.js';
import { ConnectionsService } from './connections.service.js';
@Controller('connections')
@UseGuards(OrgGuard)
export class ConnectionsController {
  constructor(private readonly connections: ConnectionsService) {}
  @Get('health')
  health(@OrgId() orgId: string) {
    return this.connections.health(orgId);
  }
}
