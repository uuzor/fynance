import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { OrgGuard, OrgId } from '../tenancy/org-context.js';
import { ChangeOrdersService } from './change-orders.service.js';

@Controller('change-orders')
@UseGuards(OrgGuard)
export class ChangeOrdersController {
  constructor(private readonly changeOrders: ChangeOrdersService) {}

  @Post()
  create(@OrgId() orgId: string, @Body() body: unknown) {
    return this.changeOrders.createDraft(
      orgId,
      (body ?? {}) as Record<string, unknown>,
    );
  }
}
