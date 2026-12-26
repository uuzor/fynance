import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { ChannelsService } from '../channels/channels.service.js';
import { DbService } from '../db/db.service.js';
import { resolveActorId } from '../tenancy/actor.js';
import {
  normaliseActionReason,
  normaliseCostCorrection,
} from './cost-actions.js';

function isoDay(value: unknown): string {
  return value instanceof Date
    ? value.toISOString().slice(0, 10)
    : String(value).slice(0, 10);
}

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
    private readonly db: DbService,
    private readonly channels: ChannelsService,
  ) {}

  private async audit(
    client: PoolClient,
    orgId: string,
    action: string,
    entityType: string,
    entityId: string,
    before: unknown,
    after: unknown,
  ): Promise<void> {
    const actorId = await resolveActorId(client, orgId);
    await client.query(
      `insert into audit_log
         (org_id, actor_type, actor_id, action, entity_type, entity_id, before, after)
       values ($1, 'user', $2, $3, $4, $5, $6::jsonb, $7::jsonb)`,
      [
        orgId,
        actorId,
        action,
        entityType,
        entityId,
        before === null ? null : JSON.stringify(before),
        after === null ? null : JSON.stringify(after),
      ],
    );
  }

  async correct(orgId: string, costRecordId: string, body: unknown) {
    return this.db.withOrg(orgId, async (client) => {
      const record = await client.query<{
        id: string;
        vendor_name_raw: string | null;
        amount_cents: number;
        allocated_cents: number;
        incurred_on: string;
        status: string;
        superseded_by_id: string | null;
      }>(
        `select id, vendor_name_raw, amount_cents, allocated_cents, incurred_on,
                status::text, superseded_by_id
           from cost_record where id = $1 for update`,
        [costRecordId],
      );
      const row = record.rows[0];
      if (!row) throw new NotFoundException('cost record not found');
      if (row.superseded_by_id) {
        throw new BadRequestException(
          'cost record is superseded by another record',
        );
      }

      const current = {
        vendor: row.vendor_name_raw,
        amountCents: Number(row.amount_cents),
        allocatedCents: Number(row.allocated_cents),
        incurredOn: isoDay(row.incurred_on),
      };
      const { changed } = normaliseCostCorrection(body, current);
      if (Object.keys(changed).length === 0) {
        return { id: costRecordId, ...current, status: row.status };
      }

      const saved = await client.query(
        `update cost_record
            set vendor_name_raw = coalesce($2, vendor_name_raw),
                amount_cents = coalesce($3::bigint, amount_cents),
                incurred_on = coalesce($4::date, incurred_on),
                updated_at = now()
          where id = $1
          returning id, vendor_name_raw, amount_cents, allocated_cents, incurred_on,
                    status::text`,
        [
          costRecordId,
          changed.vendor ?? null,
          changed.amountCents ?? null,
          changed.incurredOn ?? null,
        ],
      );

      await this.audit(
        client,
        orgId,
        'cost_record.correct',
        'cost_record',
        costRecordId,
        current,
        changed,
      );
      const after = saved.rows[0];
      return {
        id: after.id,
        vendor: after.vendor_name_raw,
        amountCents: Number(after.amount_cents),
        allocatedCents: Number(after.allocated_cents),
        incurredOn: isoDay(after.incurred_on),
        status: after.status,
      };
    });
  }

  async writeOff(
    orgId: string,
    costRecordId: string,
    body: { reason?: unknown } = {},
  ) {
    return this.db.withOrg(orgId, async (client) => {
      const settings = await client.query<{
        write_off_mode: string;
        write_off_requires_reason: boolean;
      }>(
        `select coalesce(s.write_off_mode::text, 'write_off') as write_off_mode,
                coalesce(s.write_off_requires_reason, true) as write_off_requires_reason
           from (select $1::uuid as org_id) x
           left join org_settings s on s.org_id = x.org_id`,
        [orgId],
      );
      const mode = settings.rows[0]?.write_off_mode ?? 'write_off';
      const reason = normaliseActionReason(
        body?.reason,
        settings.rows[0]?.write_off_requires_reason ?? true,
      );

      const record = await client.query<{
        status: string;
        amount_cents: number;
        allocated_cents: number;
        superseded_by_id: string | null;
      }>(
        `select status::text, amount_cents, allocated_cents, superseded_by_id
           from cost_record where id = $1 for update`,
        [costRecordId],
      );
      const row = record.rows[0];
      if (!row) throw new NotFoundException('cost record not found');
      if (row.superseded_by_id) {
        throw new BadRequestException(
          'cost record is superseded by another record',
        );
      }
      if (Number(row.allocated_cents) > 0) {
        throw new BadRequestException(
          'remove the job allocation before writing this cost off',
        );
      }
      if (row.status === 'ignored')
        return { id: costRecordId, status: row.status, mode, reason };

      const updated = await client.query<{ id: string; status: string }>(
        `update cost_record
            set status = 'ignored', match_method = $2, updated_at = now()
          where id = $1
          returning id, status::text`,
        [costRecordId, `write_off:${mode}`],
      );

      await client.query(
        `insert into match_decision
           (org_id, cost_record_id, action, candidate_snapshot, features, model_version,
            decided_by_type)
         values ($1, $2, 'dismiss', '[]', $3, 'manual', 'user')`,
        [orgId, costRecordId, JSON.stringify({ writeOff: true, mode, reason })],
      );
      await this.audit(
        client,
        orgId,
        'cost_record.write_off',
        'cost_record',
        costRecordId,
        { status: row.status, allocatedCents: Number(row.allocated_cents) },
        { status: 'ignored', mode, reason },
      );
      return { ...updated.rows[0], mode, reason };
    });
  }

  async confirmDuplicate(orgId: string, duplicateCostRecordId: string) {
    return this.db.withOrg(orgId, async (client) => {
      const link = await client.query<{
        id: string;
        primary_cost_record_id: string;
        duplicate_cost_record_id: string;
        detected_by: string;
        state: string;
        job_id: string | null;
      }>(
        `select l.id, l.primary_cost_record_id, l.duplicate_cost_record_id, l.detected_by,
                l.state::text, ca.job_id
           from cost_record_link l
           left join lateral (
             select job_id from cost_allocation
              where cost_record_id = l.primary_cost_record_id
              order by created_at limit 1
           ) ca on true
          where l.duplicate_cost_record_id = $1
          for update of l`,
        [duplicateCostRecordId],
      );
      const row = link.rows[0];
      if (!row) throw new NotFoundException('duplicate link not found');
      if (row.state === 'rejected') {
        throw new BadRequestException(
          'duplicate link was rejected; it cannot be confirmed',
        );
      }
      if (row.state === 'confirmed') {
        return {
          duplicateCostRecordId,
          primaryCostRecordId: row.primary_cost_record_id,
          action: 'confirmed',
        };
      }

      const actorId = await resolveActorId(client, orgId);
      await client.query(
        `update cost_record_link
            set state = 'confirmed', detected_by = 'user', decided_by = $2
          where id = $1`,
        [row.id, actorId],
      );
      await client.query(
        `update alert
            set state = 'resolved', resolved_at = now()
          where org_id = $1 and dedupe_key = $2 and state <> 'resolved'`,
        [
          orgId,
          `duplicate:link:${row.primary_cost_record_id}:${row.duplicate_cost_record_id}`,
        ],
      );
      await client.query(
        `insert into match_decision
           (org_id, cost_record_id, action, chosen_job_id, candidate_snapshot, features,
            model_version, decided_by_type)
         values ($1, $2, 'confirm', $3, '[]', $4, 'manual', 'user')`,
        [
          orgId,
          duplicateCostRecordId,
          row.job_id,
          JSON.stringify({
            duplicateConfirmed: true,
            primaryCostRecordId: row.primary_cost_record_id,
          }),
        ],
      );
      await this.audit(
        client,
        orgId,
        'cost_record_link.confirm',
        'cost_record',
        duplicateCostRecordId,
        {
          state: row.state,
          detectedBy: row.detected_by,
          primaryCostRecordId: row.primary_cost_record_id,
        },
        {
          state: 'confirmed',
          detectedBy: 'user',
          primaryCostRecordId: row.primary_cost_record_id,
        },
      );
      return {
        duplicateCostRecordId,
        primaryCostRecordId: row.primary_cost_record_id,
        action: 'confirmed',
      };
    });
  }

  async rejectDuplicate(
    orgId: string,
    duplicateCostRecordId: string,
    body: { jobId?: string | null; amountCents?: number } | null = {},
  ) {
    const input = body ?? {};
    return this.db.withOrg(orgId, async (client) => {
      const link = await client.query<{
        id: string;
        primary_cost_record_id: string;
        duplicate_cost_record_id: string;
        state: string;
        amount_cents: number;
        status: string;
      }>(
        `select l.id, l.primary_cost_record_id, l.duplicate_cost_record_id,
                l.state::text, cr.amount_cents, cr.status::text
           from cost_record_link l
           join cost_record cr on cr.id = l.duplicate_cost_record_id
          where l.duplicate_cost_record_id = $1
          for update of l, cr`,
        [duplicateCostRecordId],
      );
      const row = link.rows[0];
      if (!row) throw new NotFoundException('duplicate link not found');

      const jobId = input.jobId ?? null;
      if (jobId !== null && !isUuid(jobId)) {
        throw new BadRequestException('jobId: must be a UUID');
      }
      if (jobId) {
        const job = await client.query(`select id from job where id = $1`, [
          jobId,
        ]);
        if (job.rowCount === 0)
          throw new BadRequestException(`job not found: ${jobId}`);
      }
      const amount = Number(row.amount_cents);
      const amountCents = input.amountCents ?? amount;
      if (
        !Number.isInteger(amountCents) ||
        amountCents <= 0 ||
        amountCents > amount
      ) {
        throw new BadRequestException(
          'amountCents: must be positive and no more than the record',
        );
      }

      const actorId = await resolveActorId(client, orgId);
      await client.query(
        `update cost_record_link
            set state = 'rejected', detected_by = 'user', decided_by = $2
          where id = $1`,
        [row.id, actorId],
      );
      await client.query(
        `update alert
            set state = 'resolved', resolved_at = now()
          where org_id = $1 and dedupe_key = $2 and state <> 'resolved'`,
        [
          orgId,
          `duplicate:link:${row.primary_cost_record_id}:${row.duplicate_cost_record_id}`,
        ],
      );
      if (jobId) {
        await client.query(
          `insert into cost_allocation (org_id, cost_record_id, job_id, amount_cents)
           values ($1, $2, $3, $4)`,
          [orgId, duplicateCostRecordId, jobId, amountCents],
        );
        await client.query(
          `insert into match_decision
             (org_id, cost_record_id, action, chosen_job_id, allocations, candidate_snapshot,
              features, model_version, decided_by_type)
           values ($1, $2, 'confirm', $3, $4, '[]', $5, 'manual', 'user')`,
          [
            orgId,
            duplicateCostRecordId,
            jobId,
            JSON.stringify([{ jobId, amountCents }]),
            JSON.stringify({
              duplicateRejected: true,
              primaryCostRecordId: row.primary_cost_record_id,
            }),
          ],
        );
      }
      await this.audit(
        client,
        orgId,
        'cost_record_link.reject',
        'cost_record',
        duplicateCostRecordId,
        {
          state: row.state,
          status: row.status,
          primaryCostRecordId: row.primary_cost_record_id,
        },
        {
          state: 'rejected',
          primaryCostRecordId: row.primary_cost_record_id,
          jobId,
          amountCents,
        },
      );
      return {
        duplicateCostRecordId,
        primaryCostRecordId: row.primary_cost_record_id,
        action: jobId ? 'reassigned' : 'rejected',
        jobId,
        amountCents,
      };
    });
  }

  async allocateTimeEntry(orgId: string, timeEntryId: string, jobId: string) {
    if (!isUuid(jobId)) throw new BadRequestException('jobId: must be a UUID');
    return this.db.withOrg(orgId, async (client) => {
      const job = await client.query(`select id from job where id = $1`, [
        jobId,
      ]);
      if (job.rowCount === 0)
        throw new BadRequestException(`job not found: ${jobId}`);

      const current = await client.query<{
        id: string;
        job_id: string | null;
        status: string;
        minutes: number;
      }>(
        `select id, job_id, status::text, minutes from time_entry where id = $1 for update`,
        [timeEntryId],
      );
      const row = current.rows[0];
      if (!row) throw new NotFoundException('time entry not found');

      const updated = await client.query<{
        id: string;
        job_id: string;
        status: string;
        minutes: number;
      }>(
        `update time_entry
            set job_id = $2, status = 'matched', updated_at = now()
          where id = $1
          returning id, job_id, status::text, minutes`,
        [timeEntryId, jobId],
      );
      await this.audit(
        client,
        orgId,
        'time_entry.allocate',
        'time_entry',
        timeEntryId,
        { jobId: row.job_id, status: row.status },
        { jobId, status: 'matched', minutes: Number(updated.rows[0].minutes) },
      );
      return updated.rows[0];
    });
  }

  async dismissTimeEntry(orgId: string, timeEntryId: string, reason?: string) {
    return this.timeEntryStatus(
      orgId,
      timeEntryId,
      'ignored',
      'time_entry.dismiss',
      reason,
    );
  }

  async disputeTimeEntry(orgId: string, timeEntryId: string, reason?: string) {
    return this.timeEntryStatus(
      orgId,
      timeEntryId,
      'disputed',
      'time_entry.dispute',
      reason,
    );
  }

  async writeOffTimeEntry(
    orgId: string,
    timeEntryId: string,
    body: { reason?: unknown } = {},
  ) {
    return this.db.withOrg(orgId, async (client) => {
      const settings = await client.query<{
        write_off_mode: string;
        write_off_requires_reason: boolean;
      }>(
        `select coalesce(s.write_off_mode::text, 'write_off') as write_off_mode,
                coalesce(s.write_off_requires_reason, true) as write_off_requires_reason
           from (select $1::uuid as org_id) x
           left join org_settings s on s.org_id = x.org_id`,
        [orgId],
      );
      const mode = settings.rows[0]?.write_off_mode ?? 'write_off';
      const reason = normaliseActionReason(
        body?.reason,
        settings.rows[0]?.write_off_requires_reason ?? true,
      );
      const current = await client.query<{
        id: string;
        status: string;
        job_id: string | null;
      }>(
        `select id, status::text, job_id from time_entry where id = $1 for update`,
        [timeEntryId],
      );
      const row = current.rows[0];
      if (!row) throw new NotFoundException('time entry not found');
      const updated = await client.query(
        `update time_entry
            set status = 'ignored', updated_at = now()
          where id = $1
          returning id, status::text`,
        [timeEntryId],
      );
      await this.audit(
        client,
        orgId,
        'time_entry.write_off',
        'time_entry',
        timeEntryId,
        { status: row.status, jobId: row.job_id },
        { status: 'ignored', mode, reason },
      );
      return { ...updated.rows[0], mode, reason };
    });
  }

  private async timeEntryStatus(
    orgId: string,
    timeEntryId: string,
    status: 'ignored' | 'disputed',
    action: string,
    reason?: string,
  ) {
    return this.db.withOrg(orgId, async (client) => {
      const current = await client.query<{
        id: string;
        status: string;
        job_id: string | null;
      }>(
        `select id, status::text, job_id from time_entry where id = $1 for update`,
        [timeEntryId],
      );
      const row = current.rows[0];
      if (!row) throw new NotFoundException('time entry not found');
      const updated = await client.query(
        `update time_entry
            set status = $2::cost_status, updated_at = now()
          where id = $1
          returning id, status::text`,
        [timeEntryId, status],
      );
      await this.audit(
        client,
        orgId,
        action,
        'time_entry',
        timeEntryId,
        { status: row.status, jobId: row.job_id },
        { status, reason: reason ?? null },
      );
      return updated.rows[0];
    });
  }

  async nudge(orgId: string, costRecordId: string) {
    const context = await this.db.withOrg(orgId, async (client) => {
      const pending = await client.query<{
        worker_id: string | null;
        channel: string;
        state: string;
        amount_cents: number;
        vendor_name_raw: string | null;
      }>(
        `select p.worker_id, p.channel::text, p.state, cr.amount_cents,
                cr.vendor_name_raw
           from channel_pending_confirm p
           join cost_record cr on cr.id = p.cost_record_id
          where p.cost_record_id = $1 and p.expires_at > now()
          order by p.created_at desc limit 1`,
        [costRecordId],
      );
      if (pending.rowCount === 0) {
        throw new BadRequestException('no worker is waiting on this cost');
      }
      const row = pending.rows[0];
      if (!row.worker_id) {
        throw new BadRequestException(
          'the sender is unknown, so there is nobody to nudge',
        );
      }

      const policy = await client.query<{
        reminders_per_day: number;
        sent_today: number;
        quiet_start: string;
        quiet_end: string;
        local_time: string;
      }>(
        `select coalesce(s.reminders_per_day, 1) as reminders_per_day,
                  to_char(s.quiet_hours_start, 'HH24:MI') as quiet_start,
                  to_char(s.quiet_hours_end, 'HH24:MI') as quiet_end,
                  to_char(now() at time zone o.timezone, 'HH24:MI') as local_time,
                  (select count(*)::int
                     from channel_message m
                    where m.worker_id = $2
                      and m.direction = 'outbound'
                      and m.payload->>'template' = 'nudge'
                      and m.received_at > now() - interval '1 day') as sent_today
             from org o
             left join org_settings s on s.org_id = o.id
            where o.id = $1`,
        [orgId, row.worker_id],
      );
      const limit = Number(policy.rows[0]?.reminders_per_day ?? 1);
      if (limit <= 0) {
        throw new BadRequestException('nudges are turned off in settings');
      }
      const settings = policy.rows[0];
      if (
        settings?.quiet_start &&
        settings.quiet_end &&
        settings.local_time &&
        inQuietHours(
          settings.local_time,
          settings.quiet_start,
          settings.quiet_end,
        )
      ) {
        throw new BadRequestException(
          'quiet hours are active; the nudge will wait',
        );
      }
      if (Number(settings?.sent_today ?? 0) >= limit) {
        throw new BadRequestException(
          'this worker already got their nudge for today',
        );
      }
      return row;
    });

    const workerId = context.worker_id as string;
    const amount = `$${(Number(context.amount_cents) / 100).toFixed(2)}`;
    const vendor = context.vendor_name_raw ? ` ${context.vendor_name_raw}` : '';
    const body =
      context.state === 'awaiting_amount'
        ? `Following up on the ${amount}${vendor} receipt — what was the total?`
        : `Following up on the ${amount}${vendor} charge — which job was it for?`;
    const sent = await this.channels.sendToWorker(orgId, workerId, body, {
      channel: context.channel === 'whatsapp' ? 'whatsapp' : 'sms',
      costRecordId,
      template: 'nudge',
    });

    await this.db.withOrg(orgId, async (client) => {
      await this.audit(
        client,
        orgId,
        'cost_record.nudge',
        'cost_record',
        costRecordId,
        { workerId: context.worker_id, state: context.state },
        {
          messageId: sent.id,
          channel: sent.channel,
          delivery: sent.delivery,
          error: sent.error,
        },
      );
    });
    return sent;
  }
}
