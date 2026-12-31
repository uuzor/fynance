import {
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Optional,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { WritebackService } from '../accounting/writeback.service.js';
import { AlertsService } from '../alerts/alerts.service.js';
import { CostIngestService } from '../matching/ingest.service.js';
import { OrgGuard, OrgId } from '../tenancy/org-context.js';
import { CostActionsService } from './cost-actions.service.js';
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
  private readonly logger = new Logger(CostsController.name);

  constructor(
    private readonly costs: CostsService,
    private readonly actions: CostActionsService,
    @Optional() private readonly alertEvaluator?: AlertsService,
    @Optional() private readonly ingest?: CostIngestService,
    @Optional() private readonly writeback?: WritebackService,
  ) {}

  private async afterWrite<T>(
    orgId: string,
    write: Promise<T>,
    rematchCostRecordId?: string,
    prepareCostRecordId?: string,
  ): Promise<T> {
    const result = await write;
    try {
      if (rematchCostRecordId && this.ingest) {
        await this.ingest.process(orgId, rematchCostRecordId);
      }
      const prepareId = prepareCostRecordId ?? rematchCostRecordId;
      if (prepareId && this.writeback) {
        await this.writeback.prepare(orgId, prepareId);
      }
      if (this.alertEvaluator) await this.alertEvaluator.evaluate(orgId);
    } catch (error) {
      this.logger.warn(
        `post-write refresh failed: ${(error as Error).message}`,
      );
    }
    return result;
  }

  @Get('matched')
  matched(@OrgId() orgId: string, @Query('limit') limit?: string) {
    return this.costs.matched(orgId, limit ? Number(limit) : undefined);
  }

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
    @Param('id', ParseUUIDPipe) costRecordId: string,
    @Body() body: AllocateBody | undefined,
  ) {
    const input = body ?? {};
    const allocations: AllocationInput[] =
      input.allocations ??
      (input.jobId
        ? [{ jobId: input.jobId, amountCents: input.amountCents }]
        : []);
    return this.afterWrite(
      orgId,
      this.costs.allocate(orgId, costRecordId, allocations, input.note),
      undefined,
      costRecordId,
    );
  }

  @Post('cost-records/:id/dismiss')
  @HttpCode(200)
  dismiss(
    @OrgId() orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { reason?: string },
  ) {
    return this.afterWrite(orgId, this.costs.dismiss(orgId, id, body?.reason));
  }

  @Post('cost-records/:id/dispute')
  @HttpCode(200)
  dispute(
    @OrgId() orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { reason?: string },
  ) {
    return this.afterWrite(orgId, this.costs.dispute(orgId, id, body?.reason));
  }

  @Patch('cost-records/:id')
  correct(
    @OrgId() orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.afterWrite(orgId, this.actions.correct(orgId, id, body), id);
  }

  @Post('cost-records/:id/write-off')
  @HttpCode(200)
  writeOff(
    @OrgId() orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { reason?: unknown },
  ) {
    return this.afterWrite(orgId, this.actions.writeOff(orgId, id, body ?? {}));
  }

  @Post('cost-records/:id/waive-receipt')
  @HttpCode(200)
  waiveReceipt(
    @OrgId() orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { reason?: unknown },
  ) {
    return this.afterWrite(
      orgId,
      this.actions.waiveReceipt(orgId, id, body ?? {}),
    );
  }

  @Post('cost-records/:id/duplicate/confirm')
  @HttpCode(200)
  confirmDuplicate(
    @OrgId() orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.afterWrite(orgId, this.actions.confirmDuplicate(orgId, id));
  }

  @Post('cost-records/:id/duplicate/reject')
  @HttpCode(200)
  rejectDuplicate(
    @OrgId() orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { jobId?: string | null; amountCents?: number },
  ) {
    return this.afterWrite(
      orgId,
      this.actions.rejectDuplicate(orgId, id, body ?? {}),
    );
  }

  @Post('cost-records/:id/nudge')
  @HttpCode(200)
  nudge(@OrgId() orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.afterWrite(orgId, this.actions.nudge(orgId, id));
  }

  @Post('time-entries/:id/allocate')
  allocateTimeEntry(
    @OrgId() orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { jobId?: string; amountCents?: number },
  ) {
    return this.afterWrite(
      orgId,
      this.actions.allocateTimeEntry(orgId, id, body?.jobId as string),
    );
  }

  @Post('time-entries/:id/dismiss')
  @HttpCode(200)
  dismissTimeEntry(
    @OrgId() orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { reason?: string },
  ) {
    return this.afterWrite(
      orgId,
      this.actions.dismissTimeEntry(orgId, id, body?.reason),
    );
  }

  @Post('time-entries/:id/dispute')
  @HttpCode(200)
  disputeTimeEntry(
    @OrgId() orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { reason?: string },
  ) {
    return this.afterWrite(
      orgId,
      this.actions.disputeTimeEntry(orgId, id, body?.reason),
    );
  }

  @Post('time-entries/:id/write-off')
  @HttpCode(200)
  writeOffTimeEntry(
    @OrgId() orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { reason?: unknown },
  ) {
    return this.afterWrite(
      orgId,
      this.actions.writeOffTimeEntry(orgId, id, body ?? {}),
    );
  }

  @Get('alerts')
  alerts(@OrgId() orgId: string, @Query('state') state?: string) {
    return this.costs.alerts(orgId, state);
  }

  @Post('alerts/:id/ack')
  @HttpCode(200)
  acknowledge(@OrgId() orgId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.costs.acknowledgeAlert(orgId, id);
  }
}
