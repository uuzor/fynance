import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service.js';

export interface AllocationInput {
  jobId: string;
  amountCents?: number;
}

@Injectable()
export class CostsService {
  constructor(private readonly db: DbService) {}

  async review(orgId: string, options: { kind?: string; limit?: number; offset?: number }) {
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const offset = Math.max(options.offset ?? 0, 0);

    return this.db.withOrg(orgId, async (client) => {
      const result = await client.query(
        `select item_kind, item_id, status::text, cost_type::text, amount_cents, currency,
                incurred_on, vendor, description, source_provider, confidence, created_at
           from review_item
          where ($1::text is null or item_kind = $1)
          order by incurred_on desc, created_at desc
          limit $2 offset $3`,
        [options.kind ?? null, limit, offset],
      );
      return { items: result.rows, limit, offset };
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
    if (allocations.length === 0) throw new BadRequestException('allocations are required');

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
        throw new BadRequestException('cost record is superseded by another record');
      }

      const amount = Number(row.amount_cents);
      const requested = allocations.map((allocation) => ({
        jobId: allocation.jobId,
        amountCents: allocation.amountCents ?? Math.floor(amount / allocations.length),
      }));
      const total = requested.reduce((sum, allocation) => sum + allocation.amountCents, 0);
      if (total > amount) {
        throw new BadRequestException(
          `allocations total ${total} exceeds record amount ${amount}`,
        );
      }
      if (requested.some((allocation) => allocation.amountCents <= 0)) {
        throw new BadRequestException('each allocation must be positive');
      }

      await client.query('delete from cost_allocation where cost_record_id = $1', [costRecordId]);
      for (const allocation of requested) {
        await client.query(
          `insert into cost_allocation (org_id, cost_record_id, job_id, amount_cents)
           values ($1, $2, $3, $4)`,
          [orgId, costRecordId, allocation.jobId, allocation.amountCents],
        );
      }

      await client.query(
        `insert into match_decision
           (org_id, cost_record_id, action, chosen_job_id, allocations, candidate_snapshot,
            features, model_version, decided_by_type)
         values ($1, $2, $3::match_action, $4, $5, $6, $7, $8, 'user')`,
        [
          orgId,
          costRecordId,
          requested.length > 1 ? 'split' : 'confirm',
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
      return { costRecord: updated.rows[0], allocations: requested };
    });
  }

  async dismiss(orgId: string, costRecordId: string, reason?: string) {
    return this.db.withOrg(orgId, async (client) => {
      const updated = await client.query(
        `update cost_record
            set status = 'ignored', updated_at = now()
          where id = $1 and superseded_by_id is null and allocated_cents = 0
          returning id, status::text`,
        [costRecordId],
      );
      if (updated.rowCount === 0) {
        throw new BadRequestException('record is allocated, superseded, or missing');
      }

      await client.query(
        `insert into match_decision
           (org_id, cost_record_id, action, candidate_snapshot, features, model_version,
            decided_by_type)
         values ($1, $2, 'dismiss', '[]', $3, 'manual', 'user')`,
        [orgId, costRecordId, JSON.stringify(reason ? { reason } : {})],
      );
      return updated.rows[0];
    });
  }

  async dispute(orgId: string, costRecordId: string, reason?: string) {
    return this.db.withOrg(orgId, async (client) => {
      const updated = await client.query(
        `update cost_record
            set status = 'disputed', updated_at = now()
          where id = $1 and superseded_by_id is null
          returning id, status::text`,
        [costRecordId],
      );
      if (updated.rowCount === 0) throw new NotFoundException('cost record not found');

      await client.query(
        `insert into audit_log (org_id, actor_type, action, entity_type, entity_id, after)
         values ($1, 'user', 'cost_record.dispute', 'cost_record', $2, $3)`,
        [orgId, costRecordId, JSON.stringify({ reason: reason ?? null })],
      );
      return updated.rows[0];
    });
  }

  async alerts(orgId: string, state?: string) {
    return this.db.withOrg(orgId, async (client) => {
      const result = await client.query(
        `select id, type::text, severity::text, state::text, title, detail, job_id,
                cost_record_id, first_seen_at, last_seen_at
           from alert
          where ($1::text is null or state::text = $1)
          order by last_seen_at desc
          limit 100`,
        [state ?? 'open'],
      );
      return result.rows;
    });
  }

  async acknowledgeAlert(orgId: string, alertId: string) {
    return this.db.withOrg(orgId, async (client) => {
      const updated = await client.query(
        `update alert
            set state = 'acknowledged', acknowledged_at = now()
          where id = $1 and state in ('open', 'snoozed')
          returning id, state::text`,
        [alertId],
      );
      if (updated.rowCount === 0) throw new NotFoundException('alert not found');
      return updated.rows[0];
    });
  }
}
