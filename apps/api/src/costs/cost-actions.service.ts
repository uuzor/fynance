import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ChannelsService } from '../channels/channels.service.js';
import { ConvexService } from '../db/convex.service.js';
import { requestActorId } from '../tenancy/actor.js';
import {
  normaliseActionReason,
  normaliseCostCorrection,
} from './cost-actions.js';

function isUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}

export function inQuietHours(
  localTime: string,
  start: string,
  end: string,
): boolean {
  return start > end
    ? localTime >= start || localTime < end
    : localTime >= start && localTime < end;
}

@Injectable()
export class CostActionsService {
  constructor(
    private readonly convex: ConvexService,
    private readonly channels: ChannelsService,
  ) {}

  async correct(orgId: string, costRecordId: string, body: unknown) {
    const row = await this.convex.query<{
      id: string;
      vendor: string | null;
      amountCents: number;
      allocatedCents: number;
      incurredOn: string;
      status: string;
      supersededBy: string | null;
    } | null>('costActions:correctionTarget', { orgId, costRecordId });
    if (!row) throw new NotFoundException('cost record not found');
    if (row.supersededBy) {
      throw new BadRequestException(
        'cost record is superseded by another record',
      );
    }
    const current = {
      vendor: row.vendor,
      amountCents: row.amountCents,
      allocatedCents: row.allocatedCents,
      incurredOn: row.incurredOn,
    };
    const { changed } = normaliseCostCorrection(body, current);
    if (Object.keys(changed).length === 0) {
      return { id: costRecordId, ...current, status: row.status };
    }
    return await this.convex.mutation('costActions:applyCorrection', {
      orgId,
      costRecordId,
      changed,
      actorId: requestActorId(orgId),
    });
  }

  async writeOff(
    orgId: string,
    costRecordId: string,
    body: { reason?: unknown } = {},
  ) {
    const context = await this.convex.query<{
      mode: string;
      requiresReason: boolean;
      status: string;
      allocatedCents: number;
      supersededBy: string | null;
    } | null>('costActions:writeOffContext', { orgId, costRecordId });
    if (!context) throw new NotFoundException('cost record not found');
    if (context.supersededBy) {
      throw new BadRequestException(
        'cost record is superseded by another record',
      );
    }
    if (context.allocatedCents > 0) {
      throw new BadRequestException(
        'remove the job allocation before writing this cost off',
      );
    }
    const reason = normaliseActionReason(
      body?.reason,
      context.requiresReason,
    );
    return await this.convex.mutation('costActions:writeOff', {
      orgId,
      costRecordId,
      mode: context.mode,
      reason,
      actorId: requestActorId(orgId),
    });
  }

  async waiveReceipt(
    orgId: string,
    costRecordId: string,
    body: { reason?: unknown } = {},
  ) {
    const reason =
      typeof body?.reason === 'string' && body.reason.trim()
        ? body.reason.trim()
        : 'Receipt waived from close day';
    return await this.convex.mutation('costActions:waiveReceipt', {
      orgId,
      costRecordId,
      reason,
      actorId: requestActorId(orgId),
    });
  }

  async confirmDuplicate(orgId: string, duplicateCostRecordId: string) {
    return await this.convex.mutation('costActions:confirmDuplicate', {
      orgId,
      duplicateCostRecordId,
      actorId: requestActorId(orgId),
    });
  }

  async rejectDuplicate(
    orgId: string,
    duplicateCostRecordId: string,
    body: { jobId?: string | null; amountCents?: number } | null = {},
  ) {
    const input = body ?? {};
    const jobId = input.jobId ?? null;
    if (jobId !== null && !isUuid(jobId)) {
      throw new BadRequestException('jobId: must be a UUID');
    }
    if (
      input.amountCents !== undefined &&
      (!Number.isInteger(input.amountCents) || input.amountCents <= 0)
    ) {
      throw new BadRequestException(
        'amountCents: must be positive and no more than the record',
      );
    }
    return await this.convex.mutation('costActions:rejectDuplicate', {
      orgId,
      duplicateCostRecordId,
      jobId,
      amountCents: input.amountCents ?? null,
      actorId: requestActorId(orgId),
    });
  }

  async allocateTimeEntry(orgId: string, timeEntryId: string, jobId: string) {
    if (!isUuid(jobId)) throw new BadRequestException('jobId: must be a UUID');
    return await this.convex.mutation('costActions:allocateTimeEntry', {
      orgId,
      timeEntryId,
      jobId,
      actorId: requestActorId(orgId),
    });
  }

  async dismissTimeEntry(orgId: string, timeEntryId: string, reason?: string) {
    return await this.convex.mutation('costActions:dismissTimeEntry', {
      orgId,
      timeEntryId,
      reason: reason ?? null,
      actorId: requestActorId(orgId),
    });
  }

  async disputeTimeEntry(orgId: string, timeEntryId: string, reason?: string) {
    return await this.convex.mutation('costActions:disputeTimeEntry', {
      orgId,
      timeEntryId,
      reason: reason ?? null,
      actorId: requestActorId(orgId),
    });
  }

  async writeOffTimeEntry(
    orgId: string,
    timeEntryId: string,
    body: { reason?: unknown } = {},
  ) {
    const settings = await this.convex.query<{
      writeOffMode: string;
      writeOffRequiresReason: boolean;
    }>('settings:get', { orgId });
    const reason = normaliseActionReason(
      body?.reason,
      settings.writeOffRequiresReason,
    );
    return await this.convex.mutation('costActions:writeOffTimeEntry', {
      orgId,
      timeEntryId,
      mode: settings.writeOffMode,
      reason,
      actorId: requestActorId(orgId),
    });
  }

  async nudge(orgId: string, costRecordId: string) {
    const context = await this.convex.query<{
      worker_id: string;
      channel: string;
      state: string;
      amount_cents: number;
      vendor_name_raw: string | null;
    }>('costActions:nudgeContext', { orgId, costRecordId });

    const amount = `$${(Number(context.amount_cents) / 100).toFixed(2)}`;
    const vendor = context.vendor_name_raw ? ` ${context.vendor_name_raw}` : '';
    const body =
      context.state === 'awaiting_amount'
        ? `Following up on the ${amount}${vendor} receipt — what was the total?`
        : `Following up on the ${amount}${vendor} charge — which job was it for?`;
    const sent = await this.channels.sendToWorker(
      orgId,
      context.worker_id,
      body,
      {
        channel: context.channel === 'whatsapp' ? 'whatsapp' : 'sms',
        costRecordId,
        template: 'nudge',
      },
    );

    await this.convex.mutation('costActions:auditNudge', {
      orgId,
      costRecordId,
      workerId: context.worker_id,
      state: context.state,
      messageId: sent.id,
      channel: sent.channel,
      delivery: sent.delivery,
      error: sent.error,
      actorId: requestActorId(orgId),
    });
    return sent;
  }
}
