import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DbService } from '../db/db.service.js';
import { resolveActorId } from '../tenancy/actor.js';
import { buildReviewItems } from './review.js';

export interface AllocationInput {
  jobId: string;
  amountCents?: number;
}

function bounded(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.trunc(value), min), max);
}

@Injectable()
export class CostsService {
  constructor(private readonly db: DbService) {}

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

  async review(
    orgId: string,
    options: { kind?: string; limit?: number; offset?: number },
  ) {
    const limit = bounded(options.limit, 50, 1, 200);
    const offset = bounded(options.offset, 0, 0, Number.MAX_SAFE_INTEGER);

    return this.db.withOrg(orgId, async (client) => {
      const [thresholds, bases] = await Promise.all([
        client.query<{ auto_propose_threshold: number; ask_threshold: number }>(
          `select coalesce(auto_propose_threshold, 0.900)::float8 as auto_propose_threshold,
                  coalesce(ask_threshold, 0.550)::float8 as ask_threshold
             from org_settings where org_id = $1
            union all
           select 0.900::float8, 0.550::float8
            where not exists (select 1 from org_settings where org_id = $1)
            limit 1`,
          [orgId],
        ),
        client.query(
          `select 'cost_record'::text as item_kind, cr.id as item_id, cr.status::text,
                  cr.cost_type::text, cr.amount_cents, cr.currency, cr.incurred_on,
                  cr.vendor_name_raw as vendor, cr.description,
                  cr.source_provider::text, cr.confidence, cr.created_at,
                  cr.source::text as source, cr.source_external_id
             from cost_record cr
            where cr.status in ('unmatched', 'proposed')
              and ($1::text is null or $1::text = 'cost_record')
            union all
           select 'time_entry', te.id, te.status::text, 'labour',
                  (round(te.minutes::numeric
                    * coalesce(te.loaded_rate_cents, w.loaded_rate_cents, o.loaded_rate_cents, 0) / 60))::bigint,
                  te.currency, te.work_date, w.display_name,
                  'Labour ' || te.minutes || ' min', te.source_provider::text, te.confidence,
                  te.created_at, te.source_provider::text, te.source_external_id
             from time_entry te
             join org o on o.id = te.org_id
             left join worker w on w.id = te.worker_id
            where te.status in ('unmatched', 'proposed')
              and ($1::text is null or $1::text = 'time_entry')
            order by incurred_on desc, created_at desc, item_id
            limit $2 offset $3`,
          [options.kind ?? null, limit, offset],
        ),
      ]);

      const costIds = bases.rows
        .filter((row) => row.item_kind === 'cost_record')
        .map((row) => row.item_id);
      const empty = { rows: [] as never[] };
      const [candidates, attachments, links, pending, messages] =
        await Promise.all(
          costIds.length === 0
            ? [
                Promise.resolve(empty),
                Promise.resolve(empty),
                Promise.resolve(empty),
                Promise.resolve(empty),
                Promise.resolve(empty),
              ]
            : [
                client.query(
                  `select mc.cost_record_id, mc.job_id, mc.rank, mc.score::float8, mc.signals,
                        j.job_number, j.reference,
                        coalesce(nullif(j.display_name, ''), nullif(j.title, ''), j.job_number,
                                 left(j.id::text, 8)) as label,
                        c.display_name as customer
                   from match_candidate mc
                   join job j on j.id = mc.job_id
                   left join customer c on c.id = j.customer_id
                  where mc.cost_record_id = any($1::uuid[])
                  order by mc.cost_record_id, mc.rank`,
                  [costIds],
                ),
                client.query(
                  `select id, cost_record_id, content_type, size_bytes
                   from attachment
                  where cost_record_id = any($1::uuid[])
                  order by created_at, id`,
                  [costIds],
                ),
                client.query(
                  `select l.duplicate_cost_record_id, l.primary_cost_record_id,
                        p.amount_cents, p.vendor_name_raw, p.incurred_on, p.source_external_id,
                        ca.job_id,
                        coalesce(nullif(j.display_name, ''), nullif(j.title, ''), j.job_number,
                                 left(j.id::text, 8)) as job_label
                   from cost_record_link l
                   join cost_record p on p.id = l.primary_cost_record_id
                   left join lateral (
                     select job_id from cost_allocation
                      where cost_record_id = p.id order by created_at, id limit 1
                   ) ca on true
                   left join job j on j.id = ca.job_id
                  where l.duplicate_cost_record_id = any($1::uuid[])
                    and l.state = 'proposed'
                  order by l.created_at, l.id`,
                  [costIds],
                ),
                client.query(
                  `select p.cost_record_id, p.worker_id, w.display_name as worker_name,
                        p.channel::text, p.created_at, p.expires_at, p.state, p.candidates
                   from channel_pending_confirm p
                   join worker w on w.id = p.worker_id
                  where p.cost_record_id = any($1::uuid[])
                    and p.expires_at > now()
                  order by p.created_at, p.id`,
                  [costIds],
                ),
                client.query(
                  `select distinct on (cm.cost_record_id)
                        cm.cost_record_id, cm.worker_id, w.display_name as worker_name,
                        cm.channel::text, cm.body, cm.media_refs, cm.received_at
                   from channel_message cm
                   left join worker w on w.id = cm.worker_id
                  where cm.cost_record_id = any($1::uuid[])
                    and cm.direction = 'inbound'
                  order by cm.cost_record_id, cm.received_at desc, cm.id desc`,
                  [costIds],
                ),
              ],
        );

      const threshold = thresholds.rows[0] ?? {
        auto_propose_threshold: 0.9,
        ask_threshold: 0.55,
      };
      return {
        items: buildReviewItems(
          bases.rows,
          candidates.rows,
          attachments.rows,
          links.rows,
          pending.rows,
          messages.rows,
          threshold,
        ),
        limit,
        offset,
      };
    });
  }

  /** Recently matched costs, for the workbench's "done" counter. */
  async matched(orgId: string, limit = 50) {
    const safeLimit = bounded(limit, 50, 1, 200);
    return this.db.withOrg(orgId, async (client) => {
      const result = await client.query(
        `select cr.id, cr.vendor_name_raw as vendor, cr.amount_cents,
                cr.source::text, cr.incurred_on, cr.updated_at,
                ca.job_id,
                coalesce(nullif(j.display_name, ''), nullif(j.title, ''), j.job_number,
                         left(j.id::text, 8)) as job_label,
                j.job_number, j.reference
           from cost_record cr
           join cost_allocation ca on ca.cost_record_id = cr.id
           join job j on j.id = ca.job_id
          where cr.status = 'matched' and cr.superseded_by_id is null
          order by cr.updated_at desc, cr.id
          limit $1`,
        [safeLimit],
      );
      return {
        items: result.rows.map((row) => ({
          id: row.id,
          vendor: row.vendor,
          amountCents: Number(row.amount_cents),
          source: row.source,
          incurredOn: row.incurred_on,
          updatedAt: row.updated_at,
          jobId: row.job_id,
          jobLabel: row.job_label,
          jobNumber: row.job_number,
          reference: row.reference,
        })),
      };
    });
  }

  /**
   * Replaces the record's allocations with the requested set. Triggers move the
   * status and recompute every affected job summary.
   */
  async allocate(
    orgId: string,
    costRecordId: string,
    allocations: AllocationInput[],
    note?: string,
  ) {
    if (!Array.isArray(allocations) || allocations.length === 0) {
      throw new BadRequestException('allocations: must be a non-empty array');
    }
    for (const allocation of allocations) {
      if (
        !allocation ||
        typeof allocation.jobId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          allocation.jobId,
        )
      ) {
        throw new BadRequestException(
          'allocations: each entry needs a valid jobId',
        );
      }
      if (
        allocation.amountCents !== undefined &&
        (!Number.isInteger(allocation.amountCents) ||
          allocation.amountCents <= 0)
      ) {
        throw new BadRequestException(
          'allocations: amountCents must be a positive integer',
        );
      }
    }
    if (
      new Set(allocations.map((allocation) => allocation.jobId)).size !==
      allocations.length
    ) {
      throw new BadRequestException('allocations: each job may appear once');
    }

    return this.db.withOrg(orgId, async (client) => {
      const record = await client.query<{
        id: string;
        amount_cents: string;
        status: string;
        superseded_by_id: string | null;
      }>(
        `select id, amount_cents, status::text, superseded_by_id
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

      const previous = await client.query<{
        job_id: string;
        amount_cents: number;
      }>(
        `select job_id, amount_cents from cost_allocation
          where cost_record_id = $1 order by created_at`,
        [costRecordId],
      );

      const amount = Number(row.amount_cents);
      const requested = allocations.map((allocation) => ({
        jobId: allocation.jobId,
        amountCents:
          allocation.amountCents ?? Math.floor(amount / allocations.length),
      }));
      const total = requested.reduce(
        (sum, allocation) => sum + allocation.amountCents,
        0,
      );
      if (total > amount) {
        throw new BadRequestException(
          `allocations total ${total} exceeds record amount ${amount}`,
        );
      }
      if (requested.some((allocation) => allocation.amountCents <= 0)) {
        throw new BadRequestException('each allocation must be positive');
      }

      const jobs = await client.query<{ id: string }>(
        `select id from job where id = any($1::uuid[])`,
        [requested.map((allocation) => allocation.jobId)],
      );
      const knownJobs = new Set(jobs.rows.map((job) => job.id));
      const missing = requested.find(
        (allocation) => !knownJobs.has(allocation.jobId),
      );
      if (missing)
        throw new BadRequestException(`job not found: ${missing.jobId}`);

      await client.query(
        'delete from cost_allocation where cost_record_id = $1',
        [costRecordId],
      );
      for (const allocation of requested) {
        await client.query(
          `insert into cost_allocation (org_id, cost_record_id, job_id, amount_cents)
           values ($1, $2, $3, $4)`,
          [orgId, costRecordId, allocation.jobId, allocation.amountCents],
        );
      }

      const action =
        requested.length > 1
          ? 'split'
          : previous.rowCount === 1 &&
              previous.rows[0].job_id !== requested[0].jobId
            ? 'reassign'
            : 'confirm';
      await client.query(
        `insert into match_decision
           (org_id, cost_record_id, action, chosen_job_id, allocations, candidate_snapshot,
            features, model_version, decided_by_type)
         values ($1, $2, $3::match_action, $4, $5, $6, $7, $8, 'user')`,
        [
          orgId,
          costRecordId,
          action,
          requested.length === 1 ? requested[0].jobId : null,
          JSON.stringify(requested),
          JSON.stringify([]),
          JSON.stringify(note ? { note } : {}),
          'manual',
        ],
      );

      const updated = await client.query(
        `select id, status::text, amount_cents, allocated_cents, confidence, match_method
           from cost_record where id = $1`,
        [costRecordId],
      );
      await this.audit(
        client,
        orgId,
        'cost_record.allocate',
        'cost_record',
        costRecordId,
        {
          status: row.status,
          allocations: previous.rows.map((allocation) => ({
            jobId: allocation.job_id,
            amountCents: Number(allocation.amount_cents),
          })),
        },
        {
          status: updated.rows[0]?.status ?? null,
          action,
          allocations: requested,
          note: note ?? null,
        },
      );
      return { costRecord: updated.rows[0], allocations: requested };
    });
  }

  async dismiss(orgId: string, costRecordId: string, reason?: string) {
    return this.db.withOrg(orgId, async (client) => {
      const before = await client.query<{
        status: string;
        allocated_cents: number;
        superseded_by_id: string | null;
      }>(
        `select status::text, allocated_cents, superseded_by_id
           from cost_record where id = $1 for update`,
        [costRecordId],
      );
      const row = before.rows[0];
      if (!row || row.superseded_by_id || Number(row.allocated_cents) > 0) {
        throw new BadRequestException(
          'record is allocated, superseded, or missing',
        );
      }

      const updated = await client.query(
        `update cost_record
            set status = 'ignored', updated_at = now()
          where id = $1
          returning id, status::text`,
        [costRecordId],
      );
      await client.query(
        `insert into match_decision
           (org_id, cost_record_id, action, candidate_snapshot, features, model_version,
            decided_by_type)
         values ($1, $2, 'dismiss', '[]', $3, 'manual', 'user')`,
        [orgId, costRecordId, JSON.stringify(reason ? { reason } : {})],
      );
      await this.audit(
        client,
        orgId,
        'cost_record.dismiss',
        'cost_record',
        costRecordId,
        { status: row.status },
        { status: 'ignored', reason: reason ?? null },
      );
      return updated.rows[0];
    });
  }

  async dispute(orgId: string, costRecordId: string, reason?: string) {
    return this.db.withOrg(orgId, async (client) => {
      const before = await client.query<{ status: string }>(
        `select status::text from cost_record where id = $1 for update`,
        [costRecordId],
      );
      const row = before.rows[0];
      if (!row) throw new NotFoundException('cost record not found');

      const updated = await client.query(
        `update cost_record
            set status = 'disputed', updated_at = now()
          where id = $1 and superseded_by_id is null
          returning id, status::text`,
        [costRecordId],
      );
      if (updated.rowCount === 0) {
        throw new BadRequestException('cost record is superseded');
      }

      await this.audit(
        client,
        orgId,
        'cost_record.dispute',
        'cost_record',
        costRecordId,
        { status: row.status },
        { status: 'disputed', reason: reason ?? null },
      );
      return updated.rows[0];
    });
  }

  async alerts(orgId: string, state?: string) {
    return this.db.withOrg(orgId, async (client) => {
      const result = await client.query(
        `select a.id, a.type::text, a.severity::text, a.state::text, a.title, a.detail,
                a.job_id, a.cost_record_id, a.first_seen_at, a.last_seen_at,
                j.job_number, j.reference,
                coalesce(nullif(j.display_name, ''), nullif(j.title, ''), j.job_number,
                         left(j.id::text, 8)) as job_label
           from alert a
           left join job j on j.id = a.job_id
          where ($1::text is null or a.state::text = $1)
          order by a.last_seen_at desc, a.id
          limit 100`,
        [state ?? 'open'],
      );
      return result.rows.map((row) => ({
        id: row.id,
        type: row.type,
        severity: row.severity,
        state: row.state,
        title: row.title,
        detail: row.detail,
        jobId: row.job_id,
        costRecordId: row.cost_record_id,
        jobLabel: row.job_label,
        jobNumber: row.job_number,
        reference: row.reference,
        firstSeenAt: row.first_seen_at,
        lastSeenAt: row.last_seen_at,
      }));
    });
  }

  async acknowledgeAlert(orgId: string, alertId: string) {
    return this.db.withOrg(orgId, async (client) => {
      const current = await client.query<{ id: string; state: string }>(
        `select id, state::text from alert
          where id = $1 and state in ('open', 'snoozed')
          for update`,
        [alertId],
      );
      if (current.rowCount === 0)
        throw new NotFoundException('alert not found');
      const updated = await client.query(
        `update alert
            set state = 'acknowledged', acknowledged_at = now()
          where id = $1
          returning id, state::text`,
        [alertId],
      );
      await this.audit(
        client,
        orgId,
        'alert.acknowledge',
        'alert',
        alertId,
        { state: current.rows[0].state },
        { state: 'acknowledged' },
      );
      return updated.rows[0];
    });
  }
}
