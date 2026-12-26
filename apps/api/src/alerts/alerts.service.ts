import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DbService } from '../db/db.service.js';
import { ALERT_TYPES, type AlertType } from '../settings/settings.service.js';

export type AlertSeverity = 'low' | 'medium' | 'high';

export interface AlertDetail {
  summary: string;
  evidence: string[];
  action: string;
}

export interface AlertCandidate {
  type: AlertType;
  severity: AlertSeverity;
  dedupeKey: string;
  title: string;
  detail: AlertDetail;
  jobId?: string | null;
  costRecordId?: string | null;
  timeEntryId?: string | null;
}

export interface AlertRuleStats {
  active: number;
  created: number;
  updated: number;
  resolved: number;
  muted: boolean;
}

export interface AlertEvaluationResult {
  active: number;
  created: number;
  updated: number;
  resolved: number;
  byType: Record<AlertType, AlertRuleStats>;
}

interface AlertSettings {
  unmatchedAfterHours: number;
  receiptRequiredAboveCents: number;
  marginDeteriorationPct: number;
  notificationKinds: Partial<Record<AlertType, boolean>>;
}

interface SettingsRow {
  unmatched_after_hours: number;
  receipt_required_above_cents: number;
  margin_deterioration_pct: string;
  notification_kinds: Partial<Record<AlertType, boolean>> | null;
}

interface UnmatchedRow {
  id: string;
  amount_cents: number;
  vendor_name_raw: string | null;
  source: string;
  source_provider: string | null;
  source_external_id: string | null;
  incurred_on: string;
  created_at: string;
  age_hours: number;
}

interface MissingReceiptRow {
  id: string;
  amount_cents: number;
  vendor_name_raw: string | null;
  source: string;
  source_provider: string | null;
  source_external_id: string | null;
  incurred_on: string;
  job_id: string | null;
  job_label: string | null;
}

interface MarginRow {
  job_id: string;
  estimated_material_cents: number;
  estimated_labour_cents: number;
  known_material_cents: number;
  known_labour_cents: number;
  approved_change_order_cents: number;
  margin_pct: string | null;
  status: string;
  job_label: string;
}

interface UnbilledRow extends MarginRow {
  invoiced_total_cents: number;
  pending_change_order_cents: number;
}

interface DuplicateRow {
  primary_cost_record_id: string;
  duplicate_cost_record_id: string;
  amount_cents: number;
  vendor_name_raw: string | null;
  primary_source: string;
  primary_provider: string | null;
  primary_external_id: string | null;
  primary_incurred_on: string;
  duplicate_source: string;
  duplicate_provider: string | null;
  duplicate_external_id: string | null;
  duplicate_incurred_on: string;
  job_id: string | null;
  job_label: string | null;
}

const RECEIPT_GRACE_HOURS = 48;

const DEFAULT_SETTINGS: AlertSettings = {
  unmatchedAfterHours: 24,
  receiptRequiredAboveCents: 5000,
  marginDeteriorationPct: 80,
  notificationKinds: {},
};

function money(cents: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(cents / 100);
}

function shortDate(value: string): string {
  return new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString(
    'en-US',
    { month: 'short', day: 'numeric', timeZone: 'UTC' },
  );
}

function sourceLabel(source: string, provider: string | null): string {
  if (source === 'qbo' || provider === 'quickbooks')
    return 'QuickBooks purchase';
  if (source === 'capture') return 'Captured receipt';
  if (provider === 'jobber') return 'Jobber expense';
  return 'Cost record';
}

function jobLabel(row: { job_label: string | null; job_id: string }): string {
  return row.job_label || `job ${row.job_id.slice(0, 8)}`;
}

function pct(part: number, whole: number): number {
  return whole > 0 ? Math.round((part * 100) / whole) : 0;
}

/**
 * Sweeps the five MVP exception rules. Every rule is idempotent: a stable
 * dedupe_key updates the existing row, and a rule that stops matching resolves
 * its own alerts. Money always comes from job_cost_summary, never from a second
 * calculation here.
 */
@Injectable()
export class AlertsService {
  constructor(private readonly db: DbService) {}

  async evaluate(orgId: string): Promise<AlertEvaluationResult> {
    return this.db.withOrg(orgId, async (client) => {
      const settings = await this.loadSettings(client, orgId);
      const result = emptyResult();

      for (const type of ALERT_TYPES) {
        const stats = result.byType[type];
        if (settings.notificationKinds[type] === false) {
          stats.muted = true;
          continue;
        }

        const candidates = await this.candidates(client, orgId, settings, type);
        const activeKeys = new Set<string>();
        for (const candidate of candidates) {
          if (activeKeys.has(candidate.dedupeKey)) continue;
          activeKeys.add(candidate.dedupeKey);
          const inserted = await this.upsert(client, orgId, candidate);
          stats.active += 1;
          if (inserted) stats.created += 1;
          else stats.updated += 1;
        }

        const resolved = await client.query(
          `update alert
              set state = 'resolved', resolved_at = now()
            where org_id = $1
              and type = $2::alert_type
              and state in ('open', 'acknowledged', 'snoozed')
              and not (dedupe_key = any($3::text[]))`,
          [orgId, type, [...activeKeys]],
        );
        stats.resolved = resolved.rowCount ?? 0;
        result.active += stats.active;
        result.created += stats.created;
        result.updated += stats.updated;
        result.resolved += stats.resolved;
      }

      return result;
    });
  }

  private async loadSettings(
    client: PoolClient,
    orgId: string,
  ): Promise<AlertSettings> {
    const result = await client.query<SettingsRow>(
      `select unmatched_after_hours, receipt_required_above_cents,
              margin_deterioration_pct, notification_kinds
         from org_settings where org_id = $1`,
      [orgId],
    );
    const row = result.rows[0];
    if (!row) return { ...DEFAULT_SETTINGS };
    return {
      unmatchedAfterHours: Number(row.unmatched_after_hours),
      receiptRequiredAboveCents: Number(row.receipt_required_above_cents),
      marginDeteriorationPct: Number(row.margin_deterioration_pct),
      notificationKinds: row.notification_kinds ?? {},
    };
  }

  private candidates(
    client: PoolClient,
    orgId: string,
    settings: AlertSettings,
    type: AlertType,
  ): Promise<AlertCandidate[]> {
    if (type === 'unmatched_expense')
      return this.unmatchedCandidates(client, orgId, settings);
    if (type === 'missing_receipt')
      return this.missingReceiptCandidates(client, orgId, settings);
    if (type === 'margin_deterioration')
      return this.marginCandidates(client, orgId, settings);
    if (type === 'unbilled_extra')
      return this.unbilledCandidates(client, orgId);
    return this.duplicateCandidates(client, orgId);
  }

  private async unmatchedCandidates(
    client: PoolClient,
    orgId: string,
    settings: AlertSettings,
  ): Promise<AlertCandidate[]> {
    const result = await client.query<UnmatchedRow>(
      `select cr.id, cr.amount_cents, cr.vendor_name_raw,
              cr.source::text as source, cr.source_provider::text as source_provider,
              cr.source_external_id, cr.incurred_on, cr.created_at,
              floor(extract(epoch from (now() - cr.created_at)) / 3600)::int as age_hours
         from cost_record cr
        where cr.org_id = $1
          and cr.status = 'unmatched'
          and cr.superseded_by_id is null
          and not exists (
            select 1 from cost_record_link l
             where l.duplicate_cost_record_id = cr.id and l.state = 'proposed'
          )
          and cr.created_at <= now() - ($2::int * interval '1 hour')
        order by cr.created_at, cr.id
        limit 500`,
      [orgId, settings.unmatchedAfterHours],
    );

    return result.rows.map((row) => {
      const amount = Number(row.amount_cents);
      const vendor = row.vendor_name_raw ?? 'Unknown vendor';
      const source = sourceLabel(row.source, row.source_provider);
      const reference = row.source_external_id ?? row.id.slice(0, 8);
      return {
        type: 'unmatched_expense',
        severity: 'high',
        dedupeKey: `unmatched:cost:${row.id}`,
        title: `No job for ${vendor} ${money(amount)}`,
        detail: {
          summary: `${money(amount)} from ${source} entered ${row.age_hours} hours ago with no job link.`,
          evidence: [
            `${money(amount)} on ${source} (${reference})`,
            `Incurred ${shortDate(row.incurred_on)}`,
            'No linked job',
            `Older than ${settings.unmatchedAfterHours} hours`,
          ],
          action: 'match_to_job',
        },
        costRecordId: row.id,
      };
    });
  }

  private async missingReceiptCandidates(
    client: PoolClient,
    orgId: string,
    settings: AlertSettings,
  ): Promise<AlertCandidate[]> {
    const result = await client.query<MissingReceiptRow>(
      `select cr.id, cr.amount_cents, cr.vendor_name_raw,
              cr.source::text as source, cr.source_provider::text as source_provider,
              cr.source_external_id, cr.incurred_on, ca.job_id,
              coalesce(nullif(j.display_name, ''), nullif(j.title, ''),
                       j.job_number, left(j.id::text, 8)) as job_label
         from cost_record cr
         left join lateral (
           select job_id from cost_allocation
            where cost_record_id = cr.id
            order by created_at, id
            limit 1
         ) ca on true
         left join job j on j.id = ca.job_id
        where cr.org_id = $1
          and cr.amount_cents > $2
          and cr.status <> 'ignored'
          and cr.superseded_by_id is null
          and cr.created_at <= now() - interval '${RECEIPT_GRACE_HOURS} hours'
          and not exists (
            select 1 from attachment a where a.cost_record_id = cr.id
          )
        order by cr.amount_cents desc, cr.id
        limit 500`,
      [orgId, settings.receiptRequiredAboveCents],
    );

    return result.rows.map((row) => {
      const amount = Number(row.amount_cents);
      const vendor = row.vendor_name_raw ?? 'Unknown vendor';
      const source = sourceLabel(row.source, row.source_provider);
      const reference = row.source_external_id ?? row.id.slice(0, 8);
      return {
        type: 'missing_receipt',
        severity: 'medium',
        dedupeKey: `receipt:cost:${row.id}`,
        title: `No receipt for ${vendor} ${money(amount)}`,
        detail: {
          summary: `A ${source} above the ${money(settings.receiptRequiredAboveCents)} receipt threshold has no photo.`,
          evidence: [
            `${money(amount)} from ${source} (${reference})`,
            row.job_id
              ? `Matched to ${jobLabel({ job_id: row.job_id, job_label: row.job_label })}`
              : 'Not matched to a job yet',
            `No attachment after ${RECEIPT_GRACE_HOURS} hours`,
          ],
          action: 'request_receipt',
        },
        jobId: row.job_id,
        costRecordId: row.id,
      };
    });
  }

  private async marginCandidates(
    client: PoolClient,
    orgId: string,
    settings: AlertSettings,
  ): Promise<AlertCandidate[]> {
    const result = await client.query<MarginRow>(
      `select s.job_id, s.estimated_material_cents, s.estimated_labour_cents,
              s.known_material_cents, s.known_labour_cents,
              s.approved_change_order_cents, s.margin_pct,
              j.status::text as status,
              coalesce(nullif(j.display_name, ''), nullif(j.title, ''),
                       j.job_number, left(j.id::text, 8)) as job_label
         from job_cost_summary s
         join job j on j.id = s.job_id
        where s.org_id = $1
          and j.status not in ('completed', 'cancelled', 'archived')
          and (s.estimated_material_cents + s.estimated_labour_cents
               + s.approved_change_order_cents) > 0
          and (
            (s.estimated_material_cents > 0
             and s.known_material_cents::numeric * 100
                 >= $2::numeric * s.estimated_material_cents)
            or ((s.known_material_cents + s.known_labour_cents)::numeric * 100
                >= $2::numeric * (s.estimated_material_cents
                                  + s.estimated_labour_cents
                                  + s.approved_change_order_cents))
          )
        order by s.known_material_cents desc, s.job_id
        limit 200`,
      [orgId, settings.marginDeteriorationPct],
    );

    return result.rows.map((row) => {
      const estimatedMaterial = Number(row.estimated_material_cents);
      const estimatedLabour = Number(row.estimated_labour_cents);
      const knownMaterial = Number(row.known_material_cents);
      const knownLabour = Number(row.known_labour_cents);
      const approved = Number(row.approved_change_order_cents);
      const budget = estimatedMaterial + estimatedLabour + approved;
      const known = knownMaterial + knownLabour;
      const materialPct = pct(knownMaterial, estimatedMaterial);
      const totalPct = pct(known, budget);
      const label = jobLabel(row);
      return {
        type: 'margin_deterioration',
        severity: 'high',
        dedupeKey: `margin:job:${row.job_id}`,
        title:
          materialPct >= settings.marginDeteriorationPct
            ? `Material is ${materialPct}% spent on ${label}`
            : `Cost is ${totalPct}% of the estimate on ${label}`,
        detail: {
          summary: `Recorded cost has passed the ${settings.marginDeteriorationPct}% threshold set in settings before completion.`,
          evidence: [
            `${money(knownMaterial)} known material against a ${money(estimatedMaterial)} material budget`,
            `${money(knownLabour)} known labour against a ${money(estimatedLabour)} labour budget`,
            `${money(approved)} in approved change orders`,
            `Job status is ${row.status.replace('_', ' ')}`,
          ],
          action: 'review_job',
        },
        jobId: row.job_id,
      };
    });
  }

  private async unbilledCandidates(
    client: PoolClient,
    orgId: string,
  ): Promise<AlertCandidate[]> {
    const result = await client.query<UnbilledRow>(
      `select s.job_id, s.estimated_material_cents, s.estimated_labour_cents,
              s.known_material_cents, s.known_labour_cents,
              s.approved_change_order_cents, s.margin_pct,
              j.invoiced_total_cents, j.status::text as status,
              coalesce((
                select sum(co.amount_cents) from change_order co
                 where co.job_id = s.job_id and co.status in ('draft', 'sent')
              ), 0) as pending_change_order_cents,
              coalesce(nullif(j.display_name, ''), nullif(j.title, ''),
                       j.job_number, left(j.id::text, 8)) as job_label
         from job_cost_summary s
         join job j on j.id = s.job_id
        where s.org_id = $1
          and j.status not in ('cancelled', 'archived')
          and (s.estimated_material_cents + s.estimated_labour_cents
               + s.approved_change_order_cents) > 0
          and (s.known_material_cents + s.known_labour_cents) > 0
          and (
            (s.known_material_cents + s.known_labour_cents)
              > (s.estimated_material_cents + s.estimated_labour_cents
                 + s.approved_change_order_cents)
            or coalesce((
              select sum(co.amount_cents) from change_order co
               where co.job_id = s.job_id and co.status in ('draft', 'sent')
            ), 0) > 0
          )
        order by (s.known_material_cents + s.known_labour_cents)
                 - (s.estimated_material_cents + s.estimated_labour_cents
                    + s.approved_change_order_cents) desc,
                 s.job_id
        limit 200`,
      [orgId],
    );

    return result.rows.map((row) => {
      const budget =
        Number(row.estimated_material_cents) +
        Number(row.estimated_labour_cents) +
        Number(row.approved_change_order_cents);
      const known =
        Number(row.known_material_cents) + Number(row.known_labour_cents);
      const approved = Number(row.approved_change_order_cents);
      const invoiced = Number(row.invoiced_total_cents);
      const pending = Number(row.pending_change_order_cents);
      const label = jobLabel(row);
      return {
        type: 'unbilled_extra',
        severity: 'medium',
        dedupeKey: `extra:job:${row.job_id}`,
        title: `Extra work has no approved change order on ${label}`,
        detail: {
          summary:
            known > budget
              ? `Recorded cost is ${money(known - budget)} above the quote and approved change orders.`
              : 'Extra work is waiting on an approved change order.',
          evidence: [
            `${money(known)} known cost against ${money(budget)} quote plus approved change orders`,
            `${money(approved)} in approved change orders`,
            ...(pending > 0
              ? [`${money(pending)} still in draft or sent change orders`]
              : []),
            `Invoiced ${money(invoiced)} so far`,
          ],
          action: 'draft_change_order',
        },
        jobId: row.job_id,
      };
    });
  }

  private async duplicateCandidates(
    client: PoolClient,
    orgId: string,
  ): Promise<AlertCandidate[]> {
    const result = await client.query<DuplicateRow>(
      `select l.primary_cost_record_id, l.duplicate_cost_record_id,
              d.amount_cents, d.vendor_name_raw,
              p.source::text as primary_source,
              p.source_provider::text as primary_provider,
              p.source_external_id as primary_external_id,
              p.incurred_on as primary_incurred_on,
              d.source::text as duplicate_source,
              d.source_provider::text as duplicate_provider,
              d.source_external_id as duplicate_external_id,
              d.incurred_on as duplicate_incurred_on,
              ca.job_id,
              coalesce(nullif(j.display_name, ''), nullif(j.title, ''),
                       j.job_number, left(j.id::text, 8)) as job_label
         from cost_record_link l
         join cost_record p on p.id = l.primary_cost_record_id
         join cost_record d on d.id = l.duplicate_cost_record_id
         left join lateral (
           select job_id from cost_allocation
            where cost_record_id = p.id
            order by created_at, id
            limit 1
         ) ca on true
         left join job j on j.id = ca.job_id
        where l.org_id = $1
          and l.state = 'proposed'
        order by l.created_at, l.id
        limit 200`,
      [orgId],
    );

    return result.rows.map((row) => {
      const amount = Number(row.amount_cents);
      const vendor = row.vendor_name_raw ?? 'another charge';
      const primarySource = sourceLabel(
        row.primary_source,
        row.primary_provider,
      );
      const duplicateSource = sourceLabel(
        row.duplicate_source,
        row.duplicate_provider,
      );
      return {
        type: 'duplicate',
        severity: 'low',
        dedupeKey: `duplicate:link:${row.primary_cost_record_id}:${row.duplicate_cost_record_id}`,
        title: `Possible duplicate: ${vendor} ${money(amount)}`,
        detail: {
          summary: `Two charges for ${money(amount)} from ${vendor} arrived close together.`,
          evidence: [
            `${primarySource} on ${shortDate(row.primary_incurred_on)} (${row.primary_external_id ?? row.primary_cost_record_id.slice(0, 8)})`,
            `${duplicateSource} on ${shortDate(row.duplicate_incurred_on)} (${row.duplicate_external_id ?? row.duplicate_cost_record_id.slice(0, 8)})`,
            'Duplicate mode is set to confirm',
          ],
          action: 'confirm_duplicate',
        },
        jobId: row.job_id,
        costRecordId: row.duplicate_cost_record_id,
      };
    });
  }

  private async upsert(
    client: PoolClient,
    orgId: string,
    candidate: AlertCandidate,
  ): Promise<boolean> {
    const result = await client.query<{ inserted: boolean }>(
      `insert into alert
         (org_id, type, severity, state, job_id, cost_record_id, time_entry_id,
          dedupe_key, title, detail, first_seen_at, last_seen_at)
       values ($1, $2::alert_type, $3::alert_severity, 'open', $4::uuid,
               $5::uuid, $6::uuid, $7, $8, $9::jsonb, now(), now())
       on conflict (org_id, dedupe_key) do update
         set type = excluded.type,
             severity = excluded.severity,
             state = case when alert.state = 'resolved' then 'open' else alert.state end,
             resolved_at = case when alert.state = 'resolved' then null else alert.resolved_at end,
             job_id = coalesce(excluded.job_id, alert.job_id),
             cost_record_id = coalesce(excluded.cost_record_id, alert.cost_record_id),
             time_entry_id = coalesce(excluded.time_entry_id, alert.time_entry_id),
             title = excluded.title,
             detail = excluded.detail,
             last_seen_at = now()
       returning (xmax = 0) as inserted`,
      [
        orgId,
        candidate.type,
        candidate.severity,
        candidate.jobId ?? null,
        candidate.costRecordId ?? null,
        candidate.timeEntryId ?? null,
        candidate.dedupeKey,
        candidate.title,
        JSON.stringify(candidate.detail),
      ],
    );
    return result.rows[0]?.inserted ?? true;
  }
}

function emptyResult(): AlertEvaluationResult {
  const byType = Object.fromEntries(
    ALERT_TYPES.map((type) => [
      type,
      { active: 0, created: 0, updated: 0, resolved: 0, muted: false },
    ]),
  ) as Record<AlertType, AlertRuleStats>;
  return { active: 0, created: 0, updated: 0, resolved: 0, byType };
}
