import { Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service.js';

export interface JobListQuery {
  status?: string;
  review?: string;
  limit?: number;
  offset?: number;
}

@Injectable()
export class JobsService {
  constructor(private readonly db: DbService) {}

  async list(orgId: string, query: JobListQuery) {
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    const offset = Math.max(query.offset ?? 0, 0);

    return this.db.withOrg(orgId, async (client) => {
      const result = await client.query(
        `select j.id, j.job_number, j.title, j.status::text as status, j.raw_status,
                c.display_name as customer, j.start_at, j.completed_at, j.quoted_total_cents,
                s.estimated_material_cents, s.estimated_labour_cents, s.known_material_cents,
                s.known_labour_cents, s.proposed_cents, s.variance_cents, s.margin_pct,
                s.review_status
           from job j
           left join customer c on c.id = j.customer_id
           left join job_cost_summary s on s.job_id = j.id
          where ($1::text is null or j.status::text = $1)
            and ($2::text is null or s.review_status = $2)
          order by coalesce(j.start_at, j.created_at) desc
          limit $3 offset $4`,
        [query.status ?? null, query.review ?? null, limit, offset],
      );
      return { items: result.rows, limit, offset };
    });
  }

  async detail(orgId: string, jobId: string) {
    return this.db.withOrg(orgId, async (client) => {
      const job = await client.query(
        `select j.*, c.display_name as customer, p.line1, p.city, p.region,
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

      const [lines, labour, allocations] = await Promise.all([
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
                  cr.vendor_name_raw, cr.description, cr.incurred_on
             from cost_allocation ca
             join cost_record cr on cr.id = ca.cost_record_id
            where ca.job_id = $1
            order by cr.incurred_on desc`,
          [jobId],
        ),
      ]);

      return {
        job: job.rows[0],
        costLines: lines.rows,
        timeEntries: labour.rows,
        allocations: allocations.rows,
      };
    });
  }
}
