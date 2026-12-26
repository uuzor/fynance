import { Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service.js';

export interface DuplicateResult {
  linked: boolean;
  primaryCostRecordId?: string;
  duplicateCostRecordId?: string;
  state?: 'proposed' | 'confirmed';
}

interface CostRow {
  id: string;
  source: string;
  amount_cents: string;
  incurred_on: string;
  vendor_name_raw: string | null;
  created_at: string;
  has_attachment: boolean;
  superseded_by_id: string | null;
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
    and not exists (
      select 1 from cost_record_link l
       where l.primary_cost_record_id = cr.id or l.duplicate_cost_record_id = cr.id
    )
  order by cr.created_at, cr.id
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
    windowDays?: number,
  ): Promise<DuplicateResult> {
    return this.db.withOrg(orgId, async (client) => {
      const currentResult = await client.query<CostRow>(
        `select cr.id, cr.source, cr.amount_cents, cr.incurred_on, cr.vendor_name_raw,
                cr.created_at, cr.superseded_by_id,
                exists (select 1 from attachment a where a.cost_record_id = cr.id) as has_attachment
           from cost_record cr where cr.id = $1`,
        [costRecordId],
      );
      const current = currentResult.rows[0];
      if (
        !current ||
        current.superseded_by_id ||
        Number(current.amount_cents) === 0
      )
        return { linked: false };

      const settings = await client.query<{
        duplicate_mode: string;
        duplicate_window_days: number;
      }>(
        `select duplicate_mode::text, duplicate_window_days
           from org_settings where org_id = $1`,
        [orgId],
      );
      const window =
        windowDays ?? Number(settings.rows[0]?.duplicate_window_days ?? 3);

      const alreadyLinked = await client.query(
        `select 1 from cost_record_link
          where primary_cost_record_id = $1 or duplicate_cost_record_id = $1
          limit 1`,
        [costRecordId],
      );
      if (alreadyLinked.rowCount) return { linked: false };

      const matches = await client.query<CostRow>(DUPLICATE_SQL, [
        costRecordId,
        current.amount_cents,
        current.incurred_on,
        window,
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
        const byCreatedAt =
          new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
        if (byCreatedAt !== 0) return byCreatedAt;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });

      const primary = pool[0];
      const duplicate = pool.find((row) => row.id !== primary.id);
      if (!duplicate) return { linked: false };

      const sameDay = duplicate.incurred_on === primary.incurred_on;
      const confidence = sameDay ? 0.9 : 0.8;
      const state =
        settings.rows[0]?.duplicate_mode === 'auto' ? 'confirmed' : 'proposed';

      const inserted = await client.query(
        `insert into cost_record_link
           (org_id, primary_cost_record_id, duplicate_cost_record_id, state, confidence, detected_by)
         values ($1, $2, $3, $4::cost_link_state, $5, 'auto')
         on conflict (org_id, primary_cost_record_id, duplicate_cost_record_id) do nothing
         returning id`,
        [orgId, primary.id, duplicate.id, state, confidence],
      );

      if (inserted.rowCount === 0) return { linked: false };

      if (state === 'proposed') {
        const amount = `$${(Number(duplicate.amount_cents) / 100).toFixed(2)}`;
        const vendor = duplicate.vendor_name_raw ?? 'another charge';
        const dedupeKey = `duplicate:link:${primary.id}:${duplicate.id}`;
        await client.query(
          `insert into alert
             (org_id, type, severity, state, cost_record_id, dedupe_key, title, detail)
           values ($1, 'duplicate', 'low', 'open', $2, $3, $4, $5::jsonb)
           on conflict (org_id, dedupe_key) do update
             set state = case when alert.state = 'resolved' then 'open' else alert.state end,
                 last_seen_at = now(),
                 detail = excluded.detail`,
          [
            orgId,
            duplicate.id,
            dedupeKey,
            `Possible duplicate: ${vendor} ${amount}`,
            JSON.stringify({
              summary: `Two charges for ${amount} from ${vendor} arrived close together.`,
              evidence: [
                `${vendor} ${amount}`,
                `Primary record ${primary.id.slice(0, 8)}`,
                'Duplicate mode is set to confirm',
              ],
              action: 'confirm_duplicate',
            }),
          ],
        );
      }

      return {
        linked: true,
        primaryCostRecordId: primary.id,
        duplicateCostRecordId: duplicate.id,
        state,
      };
    });
  }
}
