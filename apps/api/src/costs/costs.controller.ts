import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { OrgGuard, OrgId } from '../tenancy/org-context.js';
import { CostsService, type AllocationInput } from './costs.service.js';

interface AllocateBody {
  allocations?: AllocationInput[];
  jobId?: string;
  amountCents?: number;
  note?: string;
}

@Controller()
@UseGuards(OrgGuard)
export class CostsController {
  constructor(private readonly costs: CostsService) {}

  @Get('review')
  review(
    @OrgId() orgId: string,
    @Query('kind') kind?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.costs.review(orgId, {
      kind,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Post('cost-records/:id/allocate')
  allocate(
    @OrgId() orgId: string,
    @Param('id') costRecordId: string,
    @Body() body: AllocateBody,
  ) {
    const allocations: AllocationInput[] = body.allocations ?? [
      { jobId: body.jobId as string, amountCents: body.amountCents },
    ];
    return this.costs.allocate(orgId, costRecordId, allocations, body.note);
  }

  @Post('cost-records/:id/dismiss')
  @HttpCode(200)
  dismiss(@OrgId() orgId: string, @Param('id') id: string, @Body() body: { reason?: string }) {
    return this.costs.dismiss(orgId, id, body?.reason);
  }

  @Post('cost-records/:id/dispute')
  @HttpCode(200)
  dispute(@OrgId() orgId: string, @Param('id') id: string, @Body() body: { reason?: string }) {
    return this.costs.dispute(orgId, id, body?.reason);
  }

  @Get('alerts')
  alerts(@OrgId() orgId: string, @Query('state') state?: string) {
    return this.costs.alerts(orgId, state);
  }

  @Post('alerts/:id/ack')
  @HttpCode(200)
  acknowledge(@OrgId() orgId: string, @Param('id') id: string) {
    return this.costs.acknowledgeAlert(orgId, id);
  }
}
