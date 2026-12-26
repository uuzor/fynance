import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service.js';
import { resolveActorId } from '../tenancy/actor.js';

export interface JobListQuery {
  status?: string;
  review?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface OwnerFlag {
  id: string;
  jobId: string;
  text: string;
  at: string;
  author: string | null;
}

export interface JobLabels {
  id: string;
  jobNumber: string | null;
  title: string | null;
  displayName: string | null;
  reference: string | null;
  label: string;
}

interface JobLabelRow {
  id: string;
  job_number: string | null;
  title: string | null;
  display_name: string | null;
  reference: string | null;
  label?: string;
}

function formatVisitsNote(visitCount: number, crewNames: string[]): string {
  if (visitCount === 0) return crewNames.length > 0 ? `no visits yet · ${crewNames.join(', ')}` : 'no visits yet';
  const visitLabel = `${visitCount} visit${visitCount === 1 ? '' : 's'}`;
  return crewNames.length > 0 ? `${visitLabel} · ${crewNames.join(', ')}` : visitLabel;
}

function computeSchedulePct(status: string, startAt: string | null, endAt: string | null, completedAt: string | null): number {
  if (status === 'completed' || status === 'cancelled' || status === 'archived') return 100;
  if (!startAt || !endAt) return 0;
  const start = new Date(startAt).getTime();
  const end = new Date(endAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  const now = completedAt ? new Date(completedAt).getTime() : Date.now();
  const pct = ((now - start) / (end - start)) * 100;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

const LABEL_EXPRESSION = `coalesce(nullif(j.display_name, ''), nullif(j.title, ''), j.job_number, left(j.id::text, 8)) as label`;
const LABEL_COLUMNS = `j.id, j.job_number, j.title, j.display_name, j.reference, ${LABEL_EXPRESSION}`;

const EDITABLE_KEYS = ['displayName', 'reference'] as const;
type EditableKey = (typeof EDITABLE_KEYS)[number];

function toJobLabels(row: JobLabelRow): JobLabels {
  return {
    id: row.id,
    jobNumber: row.job_number,
    title: row.title,
    displayName: row.display_name,
    reference: row.reference,
    label:
      row.label ??
      row.display_name ??
      row.title ??
      row.job_number ??
      row.id.slice(0, 8),
  };
}

function asLabel(key: string, value: unknown, max: number): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw new BadRequestException(`${key}: must be text or null`);
  const text = value.trim();
  if (text.length === 0) return null;
  if (text.length > max) throw new BadRequestException(`${key}: must be ${max} characters or fewer`);
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) {
      throw new BadRequestException(`${key}: must not contain control characters`);
    }
  }
  return text;
}

export function normaliseJobLabelPatch(
  body: unknown,
  current: JobLabels,
): { labels: JobLabels; changed: Partial<JobLabels> } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('body must be an object');
  }
  const input = body as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (!EDITABLE_KEYS.includes(key as EditableKey)) {
      throw new BadRequestException(`unknown field: ${key}`);
    }
  }
  if (!('displayName' in input) && !('reference' in input)) {
    throw new BadRequestException('body needs displayName or reference');
  }

  const displayName = 'displayName' in input ? asLabel('displayName', input.displayName, 120) : current.displayName;
  const reference = 'reference' in input ? asLabel('reference', input.reference, 40) : current.reference;
  const labels: JobLabels = {
    ...current,
    displayName,
    reference,
    label: displayName ?? current.title ?? current.jobNumber ?? current.id.slice(0, 8),
  };

  const changed: Partial<JobLabels> = {};
  if (displayName !== current.displayName) changed.displayName = displayName;
  if (reference !== current.reference) changed.reference = reference;
  return { labels, changed };
}

function boundedInteger(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = value === undefined || value.trim() === '' ? fallback : Number(value);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

@Injectable()
export class JobsService {
  constructor(private readonly db: DbService) {}

  async list(orgId: string, query: JobListQuery) {
    const limit = boundedInteger(String(query.limit ?? ''), 50, 1, 200);
    const offset = boundedInteger(String(query.offset ?? ''), 0, 0, Number.MAX_SAFE_INTEGER);
    const q = query.q?.trim() || null;

    return this.db.withOrg(orgId, async (client) => {
      const result = await client.query(
        `select ${LABEL_COLUMNS}, j.status::text as status, j.raw_status,
                c.display_name as customer, j.start_at, j.end_at, j.completed_at, j.quoted_total_cents,
                p.line1, p.city, p.region,
                concat_ws(', ', p.line1, p.city) as address,
                s.estimated_material_cents, s.estimated_labour_cents, s.known_material_cents,
                s.known_labour_cents, s.proposed_cents, s.variance_cents, s.margin_pct,
                s.review_status
           from job j
           left join customer c on c.id = j.customer_id
           left join property p on p.id = j.property_id
           left join job_cost_summary s on s.job_id = j.id
          where ($1::text is null or j.status::text = $1)
            and ($2::text is null or s.review_status = $2)
            and ($3::text is null or position(lower($3) in lower(concat_ws(' ',
                  j.display_name, j.title, j.job_number, j.reference, c.display_name,
                  p.line1, p.city))) > 0)
          order by coalesce(j.start_at, j.created_at) desc
          limit $4 offset $5`,
        [query.status ?? null, query.review ?? null, q, limit, offset],
      );
      return { items: result.rows, limit, offset };
    });
  }

  async detail(orgId: string, jobId: string) {
    return this.db.withOrg(orgId, async (client) => {
      const job = await client.query(
        `select j.*, ${LABEL_EXPRESSION}, c.display_name as customer, p.line1, p.city, p.region,
                s.estimated_material_cents, s.estimated_labour_cents, s.known_material_cents,
                s.known_labour_cents, s.proposed_cents, s.approved_change_order_cents,
                s.variance_cents, s.margin_pct, s.review_status
           from job j
           left join customer c on c.id = j.customer_id
           left join property p on p.id = j.property_id
           left join job_cost_summary s on s.job_id = j.id
          where j.id = $1`,
        [jobId],
      );
      if (job.rowCount === 0) throw new NotFoundException('job not found');

      const [lines, labour, allocations, visits, estimateLines, crewOnSite] = await Promise.all([
        client.query(
          `select cost_type::text, amount_cents, currency, incurred_on, status::text
             from job_cost_line where job_id = $1 order by incurred_on desc`,
          [jobId],
        ),
        client.query(
          `select te.id, te.work_date, te.minutes, te.bill_rate_cents, te.loaded_rate_cents,
                  te.status::text, w.display_name as worker
             from time_entry te
             left join worker w on w.id = te.worker_id
            where te.job_id = $1
            order by te.work_date desc`,
          [jobId],
        ),
        client.query(
          `select ca.id, ca.amount_cents, cr.id as cost_record_id, cr.source::text, cr.status::text,
                  cr.vendor_name_raw, cr.description, cr.incurred_on, cr.source_external_id,
                  exists(select 1 from attachment a where a.cost_record_id = cr.id) as has_receipt
             from cost_allocation ca
             join cost_record cr on cr.id = ca.cost_record_id
            where ca.job_id = $1
            order by cr.incurred_on desc`,
          [jobId],
        ),
        client.query(
          `select v.id, v.start_at, v.end_at, v.status,
                  coalesce(json_agg(json_build_object(
                    'workerId', w.id, 'name', w.display_name,
                    'minutes', coalesce(jwd.minutes, 0), 'since', v.start_at
                  )) filter (where w.id is not null), '[]'::json) as crew
             from job_visit v
             left join visit_assignment va on va.visit_id = v.id
             left join worker w on w.id = va.worker_id
             left join job_worker_day jwd on jwd.worker_id = w.id and jwd.job_id = v.job_id
                                       and jwd.work_date = current_date
            where v.job_id = $1
            group by v.id
            order by v.start_at`,
          [jobId],
        ),
        client.query(
          `select id, line_type::text as line_type, description, quantity::text, unit,
                  unit_cost_cents, unit_price_cents, total_cents, category
             from estimate_line
            where job_id = $1
            order by line_type, id`,
          [jobId],
        ),
        client.query(
          `select w.id as "workerId", w.display_name as name,
                  coalesce(jwd.minutes, 0)::int as minutes,
                  v.start_at as since
             from job_visit v
             join visit_assignment va on va.visit_id = v.id
             join worker w on w.id = va.worker_id
             left join job_worker_day jwd
                    on jwd.worker_id = w.id
                   and jwd.job_id = v.job_id
                   and jwd.work_date = current_date
            where v.job_id = $1 and v.end_at is null
            order by w.display_name`,
          [jobId],
        ),
      ]);

      const row = job.rows[0] as Record<string, unknown>;
      const visitRows = visits.rows as Array<{ crew?: Array<{ name?: string | null }> }>;
      const crewNames = [
        ...new Set(
          visitRows.flatMap((visit) => (visit.crew ?? []).map((member) => member.name ?? '').filter(Boolean)),
        ),
      ];
      return {
        job: row,
        costLines: lines.rows,
        timeEntries: labour.rows,
        allocations: allocations.rows,
        visits: visits.rows,
        estimateLines: estimateLines.rows,
        crewOnSite: crewOnSite.rows,
        schedule: {
          visitCount: visitRows.length,
          visitsNote: formatVisitsNote(visitRows.length, crewNames),
          schedulePct: computeSchedulePct(
            typeof row.status === 'string' ? row.status : '',
            typeof row.start_at === 'string' ? row.start_at : null,
            typeof row.end_at === 'string' ? row.end_at : null,
            typeof row.completed_at === 'string' ? row.completed_at : null,
          ),
        },
      };
    });
  }

  async listOwnerFlags(orgId: string): Promise<OwnerFlag[]> {
    return this.db.withOrg(orgId, async (client) => {
      const result = await client.query<{
        id: string;
        job_id: string;
        body: string;
        created_at: string;
        author: string | null;
      }>(
        `select f.id, f.job_id, f.body, f.created_at, u.name as author
           from owner_flag f
           left join app_user u on u.id = f.created_by
          where f.resolved_at is null
          order by f.created_at desc`,
      );
      return result.rows.map((row) => ({
        id: row.id,
        jobId: row.job_id,
        text: row.body,
        at: row.created_at,
        author: row.author,
      }));
    });
  }

  async addOwnerFlag(orgId: string, jobId: string, body: unknown): Promise<OwnerFlag> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('body must be an object');
    }
    const input = body as { text?: unknown; body?: unknown };
    const raw = input.text ?? input.body;
    if (typeof raw !== 'string') throw new BadRequestException('text: must be text');
    const text = raw.trim();
    if (!text) throw new BadRequestException('text: is required');
    if (text.length > 500) throw new BadRequestException('text: must be 500 characters or fewer');

    return this.db.withOrg(orgId, async (client) => {
      const job = await client.query(`select id from job where id = $1`, [jobId]);
      if (job.rowCount === 0) throw new NotFoundException('job not found');
      const actorId = await resolveActorId(client, orgId);
      const saved = await client.query<{
        id: string;
        job_id: string;
        body: string;
        created_at: string;
        author: string | null;
      }>(
        `insert into owner_flag (org_id, job_id, body, created_by)
         values ($1, $2, $3, $4)
         returning id, job_id, body, created_at,
                   (select name from app_user where id = $4) as author`,
        [orgId, jobId, text, actorId],
      );
      const row = saved.rows[0];
      await client.query(
        `insert into audit_log
           (org_id, actor_type, actor_id, action, entity_type, entity_id, before, after)
         values ($1, 'user', $2, 'job.owner_flag', 'job', $3, null, $4::jsonb)`,
        [orgId, actorId, jobId, JSON.stringify({ flagId: row.id, text })],
      );
      return {
        id: row.id,
        jobId: row.job_id,
        text: row.body,
        at: row.created_at,
        author: row.author,
      };
    });
  }

  async updateLabels(orgId: string, jobId: string, body: unknown): Promise<JobLabels> {
    return this.db.withOrg(orgId, async (client) => {
      const current = await client.query<JobLabelRow>(
        `select ${LABEL_COLUMNS} from job j where j.id = $1 for update`,
        [jobId],
      );
      if (current.rowCount === 0) throw new NotFoundException('job not found');

      const before = toJobLabels(current.rows[0]);
      const { labels, changed } = normaliseJobLabelPatch(body, before);
      if (Object.keys(changed).length === 0) return before;

      const actorId = await resolveActorId(client, orgId);
      const saved = await client.query<JobLabelRow>(
        `update job j
            set display_name = $2, reference = $3, updated_at = now()
          where j.id = $1
          returning ${LABEL_COLUMNS}`,
        [jobId, labels.displayName, labels.reference],
      );

      const beforeChanged = Object.fromEntries(
        Object.keys(changed).map((key) => [key, before[key as keyof JobLabels]]),
      );
      await client.query(
        `insert into audit_log
           (org_id, actor_type, actor_id, action, entity_type, entity_id, before, after)
         values ($1, 'user', $2, 'job.update_labels', 'job', $3, $4::jsonb, $5::jsonb)`,
        [orgId, actorId, jobId, JSON.stringify(beforeChanged), JSON.stringify(changed)],
      );

      return toJobLabels(saved.rows[0]);
    });
  }
}
