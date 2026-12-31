import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ConvexService } from '../db/convex.service.js';
import { requestActorId } from '../tenancy/actor.js';
import { OrgGuard, OrgId } from '../tenancy/org-context.js';
import {
  MonthExportService,
  monthExportToCsv,
} from './month-export.service.js';
import { WritebackService } from './writeback.service.js';

interface BatchBody {
  jobId?: string;
  costRecordIds?: string[];
  process?: boolean;
}

@Controller()
@UseGuards(OrgGuard)
export class WritebackController {
  constructor(
    private readonly writeback: WritebackService,
    private readonly monthExport: MonthExportService,
    private readonly convex: ConvexService,
  ) {}

  @Get('write-back')
  list(@OrgId() orgId: string, @Query('status') status?: string) {
    return this.writeback.list(orgId, status);
  }

  @Get('write-back/eligible')
  eligible(@OrgId() orgId: string, @Query('jobId') jobId?: string) {
    return this.writeback.eligible(orgId, jobId);
  }

  @Get('write-back/batches/:batchId')
  getBatch(@OrgId() orgId: string, @Param('batchId') batchId: string) {
    return this.writeback.getBatch(orgId, batchId);
  }

  /**
   * Approves eligible matched costs into one batch and queues outbox rows.
   * Processing defaults on for the office close-day button; pass
   * `process: false` to leave the batch queued for a worker tick.
   */
  @Post('write-back/batches')
  async createBatch(@OrgId() orgId: string, @Body() body: BatchBody | undefined) {
    const input = body ?? {};
    const created = await this.writeback.createBatch(orgId, {
      jobId: input.jobId,
      costRecordIds: input.costRecordIds,
      trigger: 'manual',
    });
    let processed: Awaited<ReturnType<WritebackService['processOutbox']>> | null =
      null;
    if (created.batchId && input.process !== false && created.mode === 'live') {
      processed = await this.writeback.processOutbox(orgId, 100);
    }
    const batch = created.batchId
      ? await this.writeback.getBatch(orgId, created.batchId)
      : null;
    return { ...created, batch, processed };
  }

  @Post('write-back/batches/:batchId/recall')
  recall(
    @OrgId() orgId: string,
    @Param('batchId') batchId: string,
  ) {
    return this.writeback.recallBatch(orgId, batchId);
  }

  @Post('write-back/:id/retry')
  retry(
    @OrgId() orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.writeback.retry(orgId, id);
  }

  @Get('outbox')
  listOutbox(@OrgId() orgId: string, @Query('status') status?: string) {
    return this.writeback.listOutbox(orgId, status);
  }

  @Post('outbox/process')
  processOutbox(
    @OrgId() orgId: string,
    @Body() body: { limit?: number } | undefined,
  ) {
    const limit =
      body?.limit !== undefined && Number.isFinite(Number(body.limit))
        ? Number(body.limit)
        : 25;
    return this.writeback.processOutbox(orgId, limit);
  }

  @Post('jobs/:id/close')
  closeJob(
    @OrgId() orgId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.writeback.closeJob(orgId, id);
  }

  @Get('exports/month')
  async exportMonth(
    @OrgId() orgId: string,
    @Query('month') month: string | undefined,
    @Query('format') format: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const mode = (format ?? 'json').toLowerCase();
    if (mode !== 'json' && mode !== 'csv') {
      throw new BadRequestException('format must be json or csv');
    }
    const data = await this.monthExport.build(orgId, month);
    try {
      const job = await this.convex.mutation<{ id: string }>('exports:create', {
        orgId,
        type: 'month',
        format: mode,
        period: data.month,
        params: { month: data.month },
        requestedBy: requestActorId(orgId),
      });
      await this.convex.mutation('exports:complete', {
        orgId,
        id: job.id,
        status: 'succeeded',
        rowCount: data.summary.costRecords,
        fileRef: null,
        error: null,
      });
    } catch {
      // Export history is best-effort and must not block the download.
    }
    if (mode === 'json') return data;
    response.setHeader('content-type', 'text/csv; charset=utf-8');
    response.setHeader(
      'content-disposition',
      `attachment; filename="fynance-${data.month}.csv"`,
    );
    return monthExportToCsv(data);
  }
}
