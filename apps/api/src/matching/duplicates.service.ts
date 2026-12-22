import { Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service.js';

export interface DuplicateResult {
  linked: boolean;
  primaryCostRecordId?: string;
  duplicateCostRecordId?: string;
}

interface CostRow {
  id: string;
  source: string;
  amount_cents: string;
  incurred_on: string;
  vendor_name_raw: string | null;
  created_at: string;
  has_attachment: boolean;
}

const DUPLICATE_SQL = `
  select
    cr.id,
    cr.source,
    cr.amount_cents,
    cr.incurred_on,
    cr.vendor_name_raw,
    cr.created_at,
    exists (select 1 from attachment a where a.cost_record_id = cr.id) as has_attachment
  from cost_record cr
  where cr.id <> $1
    and cr.superseded_by_id is null
    and cr.amount_cents = $2
    and cr.incurred_on between $3::date - $4::int and $3::date + $4::int
    and cr.source is distinct from $5::cost_source
  order by cr.created_at
  limit 5
`;

/**
 * The same spend often arrives twice: a Jobber expense (amount and date only)
 * and the QuickBooks purchase or the captured receipt for it. Linking them
 * supersedes the weaker record so job cost counts the money once.
 */
@Injectable()
export class DuplicatesService {
  constructor(private readonly db: DbService) {}

  async detect(
    orgId: string,
    costRecordId: string,
    windowDays = 3,
  ): Promise<DuplicateResult> {
    return this.db.withOrg(orgId, async (client) => {
      const currentResult = await client.query<CostRow>(
        `select cr.id, cr.source, cr.amount_cents, cr.incurred_on, cr.vendor_name_raw,
                cr.created_at,
                exists (select 1 from attachment a where a.cost_record_id = cr.id) as has_attachment
           from cost_record cr where cr.id = $1`,
        [costRecordId],
      );
      const current = currentResult.rows[0];
      if (!current || Number(current.amount_cents) === 0) return { linked: false };

      const matches = await client.query<CostRow>(DUPLICATE_SQL, [
        costRecordId,
        current.amount_cents,
        current.incurred_on,
        windowDays,
        current.source,
      ]);
      if (matches.rowCount === 0) return { linked: false };

      const pool = [...matches.rows, current];
      const evidence = (row: CostRow) =>
        (row.has_attachment ? 2 : 0) +
        (row.vendor_name_raw ? 1 : 0) +
        (row.source === 'qbo' ? 1 : 0);

      pool.sort((a, b) => {
        const diff = evidence(b) - evidence(a);
        if (diff !== 0) return diff;
        return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      });

      const primary = pool[0];
      const duplicate = pool.find((row) => row.id !== primary.id);
      if (!duplicate) return { linked: false };

      const sameDay = duplicate.incurred_on === primary.incurred_on;
      const confidence = sameDay ? 0.9 : 0.8;

      const inserted = await client.query(
        `insert into cost_record_link
           (org_id, primary_cost_record_id, duplicate_cost_record_id, confidence, detected_by)
         values ($1, $2, $3, $4, 'auto')
         on conflict (org_id, primary_cost_record_id, duplicate_cost_record_id) do nothing
         returning id`,
        [orgId, primary.id, duplicate.id, confidence],
      );

      if (inserted.rowCount === 0) return { linked: false };

      return {
        linked: true,
        primaryCostRecordId: primary.id,
        duplicateCostRecordId: duplicate.id,
      };
    });
  }
}
