-- Invariants for the canonical schema. Runs in a transaction and rolls back.
-- Usage: psql -v ON_ERROR_STOP=1 -d <db> -f db/tests/invariants.sql

\set ON_ERROR_STOP on
begin;

insert into org (id, name) values ('11111111-1111-1111-1111-111111111111', 'Acme Landscape');

insert into job (id, org_id, source_provider, source_external_id, status, quoted_total_cents)
values ('22222222-2222-2222-2222-222222222222',
        '11111111-1111-1111-1111-111111111111',
        'jobber', 'gid://Jobber/Job/1', 'in_progress', 300000);

insert into job (id, org_id, source_provider, source_external_id, status)
values ('55555555-5555-5555-5555-555555555555', '11111111-1111-1111-1111-111111111111',
        'jobber', 'gid://Jobber/Job/2', 'scheduled');

insert into estimate_line (org_id, job_id, source_provider, line_type, total_cents)
values ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222',
        'jobber', 'material', 100000),
       ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222',
        'jobber', 'labour', 200000);

-- A receipt-backed cost, fully allocated to the job.
insert into cost_record (id, org_id, source, source_provider, source_external_id,
                         cost_type, amount_cents, incurred_on, vendor_name_raw, ingest_key)
values ('33333333-3333-3333-3333-333333333333',
        '11111111-1111-1111-1111-111111111111',
        'capture', null, null, 'material', 60000, current_date, 'Home Depot', 'capture:sha256:aaa');

insert into cost_allocation (org_id, cost_record_id, job_id, amount_cents)
values ('11111111-1111-1111-1111-111111111111',
        '33333333-3333-3333-3333-333333333333',
        '22222222-2222-2222-2222-222222222222', 60000);

do $$
declare
  v_status cost_status;
  v_allocated bigint;
  s record;
begin
  select status, allocated_cents into v_status, v_allocated
  from cost_record where id = '33333333-3333-3333-3333-333333333333';

  if v_status <> 'matched' then
    raise exception 'expected matched, got %', v_status;
  end if;
  if v_allocated <> 60000 then
    raise exception 'expected allocated 60000, got %', v_allocated;
  end if;

  select * into s from job_cost_summary
  where job_id = '22222222-2222-2222-2222-222222222222';

  if s.known_material_cents <> 60000 then
    raise exception 'expected known material 60000, got %', s.known_material_cents;
  end if;
  if s.estimated_material_cents <> 100000 or s.estimated_labour_cents <> 200000 then
    raise exception 'estimate rollup wrong: % / %', s.estimated_material_cents, s.estimated_labour_cents;
  end if;
  if s.variance_cents <> 240000 then
    raise exception 'expected variance 240000, got %', s.variance_cents;
  end if;
  if s.margin_pct <> 80.00 then
    raise exception 'expected margin 80.00, got %', s.margin_pct;
  end if;
  if s.review_status <> 'in_progress' then
    raise exception 'expected in_progress, got %', s.review_status;
  end if;
end
$$;

-- Over-allocation must be rejected.
do $$
begin
  begin
    insert into cost_allocation (org_id, cost_record_id, job_id, amount_cents)
    values ('11111111-1111-1111-1111-111111111111',
            '33333333-3333-3333-3333-333333333333',
            '55555555-5555-5555-5555-555555555555', 1);
    raise exception 'over-allocation was accepted';
  exception
    when check_violation or raise_exception then
      if sqlerrm like 'over-allocation was accepted%' then
        raise;
      end if;
  end;
end
$$;

-- Labour priced from minutes and loaded rate. A provider-supplied job link is
-- authoritative, so adapters store these rows already matched.
insert into time_entry (org_id, job_id, source_provider, source_external_id, work_date,
                        minutes, loaded_rate_cents, status, ingest_key)
values ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222',
        'jobber', 'gid://Jobber/TimeSheetEntry/9', current_date, 120, 6000, 'matched',
        'jobber:tse:9');

-- Unlinked labour lands in the review queue instead of on a job.
insert into time_entry (org_id, source_provider, source_external_id, work_date,
                        minutes, loaded_rate_cents, ingest_key)
values ('11111111-1111-1111-1111-111111111111', 'jobber', 'gid://Jobber/TimeSheetEntry/10',
        current_date, 90, 6000, 'jobber:tse:10');

do $$
declare v_count int;
begin
  select count(*) into v_count from review_item
  where item_kind = 'time_entry' and item_id = (
    select id from time_entry where ingest_key = 'jobber:tse:10'
  );
  if v_count <> 1 then
    raise exception 'unmatched labour missing from review queue';
  end if;
end
$$;

do $$
declare s record;
begin
  select * into s from job_cost_summary where job_id = '22222222-2222-2222-2222-222222222222';
  if s.known_labour_cents <> 12000 then
    raise exception 'expected known labour 12000, got %', s.known_labour_cents;
  end if;
  if s.variance_cents <> 228000 then
    raise exception 'expected variance 228000, got %', s.variance_cents;
  end if;
  if s.margin_pct <> 76.00 then
    raise exception 'expected margin 76.00, got %', s.margin_pct;
  end if;
end
$$;

-- An approved change order widens the budget.
insert into change_order (org_id, job_id, number, amount_cents, status, approved_at)
values ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222',
        'CO-1', 50000, 'approved', now());

do $$
declare s record;
begin
  select * into s from job_cost_summary where job_id = '22222222-2222-2222-2222-222222222222';
  if s.approved_change_order_cents <> 50000 then
    raise exception 'expected change order 50000, got %', s.approved_change_order_cents;
  end if;
  if s.variance_cents <> 278000 then
    raise exception 'expected variance 278000, got %', s.variance_cents;
  end if;
  if s.margin_pct <> 79.43 then
    raise exception 'expected margin 79.43, got %', s.margin_pct;
  end if;
end
$$;

-- A proposed (unconfirmed) match keeps the job in review and is never counted as known cost.
insert into cost_record (id, org_id, source, cost_type, amount_cents, incurred_on, ingest_key)
values ('44444444-4444-4444-4444-444444444444', '11111111-1111-1111-1111-111111111111',
        'capture', 'material', 10000, current_date, 'capture:sha256:bbb');

insert into match_candidate (org_id, cost_record_id, job_id, rank, score, model_version)
values ('11111111-1111-1111-1111-111111111111', '44444444-4444-4444-4444-444444444444',
        '22222222-2222-2222-2222-222222222222', 1, 0.72, 'rules-v1');

update cost_record set status = 'proposed' where id = '44444444-4444-4444-4444-444444444444';

do $$
begin
  perform recompute_job_cost_summary('22222222-2222-2222-2222-222222222222');
end
$$;

do $$
declare s record;
begin
  select * into s from job_cost_summary where job_id = '22222222-2222-2222-2222-222222222222';
  if s.proposed_cents <> 10000 then
    raise exception 'expected proposed 10000, got %', s.proposed_cents;
  end if;
  if s.known_material_cents <> 60000 then
    raise exception 'proposed cost leaked into known material: %', s.known_material_cents;
  end if;
  if s.review_status <> 'needs_review' then
    raise exception 'expected needs_review, got %', s.review_status;
  end if;
end
$$;

-- Splitting a cost across two jobs keeps the totals consistent.

insert into cost_record (id, org_id, source, cost_type, amount_cents, incurred_on, ingest_key)
values ('66666666-6666-6666-6666-666666666666', '11111111-1111-1111-1111-111111111111',
        'manual', 'material', 30000, current_date, 'manual:split-1');

insert into cost_allocation (org_id, cost_record_id, job_id, amount_cents)
values ('11111111-1111-1111-1111-111111111111', '66666666-6666-6666-6666-666666666666',
        '22222222-2222-2222-2222-222222222222', 10000),
       ('11111111-1111-1111-1111-111111111111', '66666666-6666-6666-6666-666666666666',
        '55555555-5555-5555-5555-555555555555', 20000);

do $$
declare
  v_status cost_status;
  v_allocated bigint;
  s record;
begin
  select status, allocated_cents into v_status, v_allocated
  from cost_record where id = '66666666-6666-6666-6666-666666666666';
  if v_status <> 'matched' or v_allocated <> 30000 then
    raise exception 'split not matched: % / %', v_status, v_allocated;
  end if;

  select * into s from job_cost_summary where job_id = '55555555-5555-5555-5555-555555555555';
  if s.known_material_cents <> 20000 then
    raise exception 'expected split share 20000, got %', s.known_material_cents;
  end if;
end
$$;

-- Partially allocated costs stay in the queue.
insert into cost_record (id, org_id, source, cost_type, amount_cents, incurred_on, ingest_key)
values ('77777777-7777-7777-7777-777777777777', '11111111-1111-1111-1111-111111111111',
        'manual', 'material', 50000, current_date, 'manual:partial-1');

insert into cost_allocation (org_id, cost_record_id, job_id, amount_cents)
values ('11111111-1111-1111-1111-111111111111', '77777777-7777-7777-7777-777777777777',
        '22222222-2222-2222-2222-222222222222', 20000);

do $$
declare v_status cost_status;
begin
  select status into v_status from cost_record where id = '77777777-7777-7777-7777-777777777777';
  if v_status <> 'proposed' then
    raise exception 'expected proposed for partial allocation, got %', v_status;
  end if;
end
$$;

-- Human-set statuses survive allocation changes.
update cost_record set status = 'disputed' where id = '77777777-7777-7777-7777-777777777777';
delete from cost_allocation where cost_record_id = '77777777-7777-7777-7777-777777777777';

do $$
declare v_status cost_status;
begin
  select status into v_status from cost_record where id = '77777777-7777-7777-7777-777777777777';
  if v_status <> 'disputed' then
    raise exception 'disputed status was overwritten: %', v_status;
  end if;
end
$$;

-- Audit log and match decisions are append-only.
insert into audit_log (org_id, actor_type, action, entity_type, entity_id, after)
values ('11111111-1111-1111-1111-111111111111', 'user', 'cost.allocate', 'cost_record',
        '33333333-3333-3333-3333-333333333333', '{"job":"22222222-2222-2222-2222-222222222222"}');

do $$
begin
  begin
    update audit_log set action = 'tampered';
    raise exception 'audit_log update was allowed';
  exception
    when raise_exception then
      if sqlerrm like 'audit_log update was allowed%' then
        raise;
      end if;
  end;
end
$$;

insert into match_decision (org_id, cost_record_id, action, chosen_job_id, decided_by_type)
values ('11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333',
        'confirm', '22222222-2222-2222-2222-222222222222', 'user');

do $$
begin
  begin
    delete from match_decision;
    raise exception 'match_decision delete was allowed';
  exception
    when raise_exception then
      if sqlerrm like 'match_decision delete was allowed%' then
        raise;
      end if;
  end;
end
$$;

-- Cross-tenant allocation is rejected by the composite foreign key.
insert into org (id, name) values ('99999999-9999-9999-9999-999999999999', 'Other Org');

do $$
begin
  begin
    insert into cost_allocation (org_id, cost_record_id, job_id, amount_cents)
    values ('99999999-9999-9999-9999-999999999999',
            '33333333-3333-3333-3333-333333333333',
            '22222222-2222-2222-2222-222222222222', 1000);
    raise exception 'cross-tenant allocation was allowed';
  exception
    when foreign_key_violation then null;
  end;
end
$$;

-- ---------------------------------------------------------------------------
-- Cross-source duplicates: the same spend recorded in two systems must be
-- counted once, and job attribution must survive the merge.
-- ---------------------------------------------------------------------------

-- A supply run that exists as a QuickBooks purchase (c9, no allocation yet)
-- and as the record the office already allocated to job 2 (c10).
insert into cost_record (id, org_id, source, source_provider, source_external_id,
                         cost_type, amount_cents, incurred_on, vendor_name_raw, ingest_key)
values ('99999999-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111',
        'qbo', 'quickbooks', 'purchase-9', 'material', 4500, current_date,
        'Ace Hardware', 'qbo:purchase:9'),
       ('99999999-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111',
        'fsm', 'jobber', 'gid://Jobber/Expense/9', 'material', 4500, current_date,
        null, 'jobber:expense:9');

insert into cost_allocation (org_id, cost_record_id, job_id, amount_cents)
values ('11111111-1111-1111-1111-111111111111',
        '99999999-2222-2222-2222-222222222222',
        '55555555-5555-5555-5555-555555555555', 4500);

-- A Jobber expense and a captured receipt for the same 600.00 purchase, both
-- already allocated to job 1.
insert into cost_record (id, org_id, source, source_provider, source_external_id,
                         cost_type, amount_cents, incurred_on, ingest_key)
values ('88888888-8888-8888-8888-888888888888', '11111111-1111-1111-1111-111111111111',
        'fsm', 'jobber', 'gid://Jobber/Expense/1', 'material', 60000, current_date,
        'jobber:expense:1');

insert into cost_allocation (org_id, cost_record_id, job_id, amount_cents)
values ('11111111-1111-1111-1111-111111111111',
        '88888888-8888-8888-8888-888888888888',
        '22222222-2222-2222-2222-222222222222', 60000);

do $$
declare s record;
begin
  select * into s from job_cost_summary where job_id = '22222222-2222-2222-2222-222222222222';
  if s.known_material_cents <> 130000 then
    raise exception 'expected 130000 before linking, got %', s.known_material_cents;
  end if;
end
$$;

-- Confirming the duplicate supersedes the FSM record; the money counts once.
insert into cost_record_link (org_id, primary_cost_record_id, duplicate_cost_record_id,
                              confidence, detected_by)
values ('11111111-1111-1111-1111-111111111111',
        '33333333-3333-3333-3333-333333333333',
        '88888888-8888-8888-8888-888888888888', 0.95, 'auto');

do $$
declare
  s record;
  v_status cost_status;
  v_superseded uuid;
begin
  select * into s from job_cost_summary where job_id = '22222222-2222-2222-2222-222222222222';
  if s.known_material_cents <> 70000 then
    raise exception 'duplicate was double counted, known material %', s.known_material_cents;
  end if;

  select status, superseded_by_id into v_status, v_superseded
  from cost_record where id = '88888888-8888-8888-8888-888888888888';
  if v_status <> 'superseded' then
    raise exception 'expected superseded, got %', v_status;
  end if;
  if v_superseded <> '33333333-3333-3333-3333-333333333333' then
    raise exception 'expected survivor link, got %', v_superseded;
  end if;

  if exists (select 1 from review_item where item_id = '88888888-8888-8888-8888-888888888888') then
    raise exception 'superseded record still in the review queue';
  end if;
end
$$;

-- Allocation changes must not resurrect a superseded record.
insert into cost_record (id, org_id, source, cost_type, amount_cents, incurred_on, ingest_key)
values ('99999999-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111',
        'fsm', 'material', 5000, current_date, 'jobber:expense:10');

insert into cost_record_link (org_id, primary_cost_record_id, duplicate_cost_record_id,
                              confidence, detected_by)
values ('11111111-1111-1111-1111-111111111111',
        '99999999-1111-1111-1111-111111111111',
        '99999999-3333-3333-3333-333333333333', 0.8, 'auto');

insert into cost_allocation (org_id, cost_record_id, job_id, amount_cents)
values ('11111111-1111-1111-1111-111111111111',
        '99999999-3333-3333-3333-333333333333',
        '22222222-2222-2222-2222-222222222222', 5000);

do $$
declare v_status cost_status;
begin
  select status into v_status from cost_record where id = '99999999-3333-3333-3333-333333333333';
  if v_status <> 'superseded' then
    raise exception 'allocation resurrected a superseded record: %', v_status;
  end if;
end
$$;

-- A proposed link waits: it must not supersede, and the duplicate stays in
-- the review queue until somebody confirms it.
insert into cost_record (id, org_id, source, cost_type, amount_cents, incurred_on, ingest_key)
values ('99999999-4444-4444-4444-444444444444', '11111111-1111-1111-1111-111111111111',
        'qbo', 'material', 4200, current_date, 'qbo:purchase:proposed-a'),
       ('99999999-5555-5555-5555-555555555555', '11111111-1111-1111-1111-111111111111',
        'fsm', 'material', 4200, current_date, 'jobber:expense:proposed-b');

insert into cost_record_link (org_id, primary_cost_record_id, duplicate_cost_record_id,
                              state, confidence, detected_by)
values ('11111111-1111-1111-1111-111111111111',
        '99999999-4444-4444-4444-444444444444',
        '99999999-5555-5555-5555-555555555555', 'proposed', 0.8, 'auto');

do $$
declare v_status cost_status;
begin
  select status into v_status from cost_record where id = '99999999-5555-5555-5555-555555555555';
  if v_status <> 'unmatched' then
    raise exception 'proposed duplicate was superseded: %', v_status;
  end if;
  if not exists (select 1 from review_item where item_id = '99999999-5555-5555-5555-555555555555') then
    raise exception 'proposed duplicate missing from the review queue';
  end if;
end
$$;

update cost_record_link set state = 'confirmed'
where duplicate_cost_record_id = '99999999-5555-5555-5555-555555555555';

do $$
declare v_status cost_status;
begin
  select status into v_status from cost_record where id = '99999999-5555-5555-5555-555555555555';
  if v_status <> 'superseded' then
    raise exception 'confirmed duplicate was not superseded: %', v_status;
  end if;
  if exists (select 1 from review_item where item_id = '99999999-5555-5555-5555-555555555555') then
    raise exception 'confirmed duplicate still in the review queue';
  end if;
end
$$;

update cost_record_link set state = 'rejected'
where duplicate_cost_record_id = '99999999-5555-5555-5555-555555555555';

do $$
declare v_status cost_status;
begin
  select status into v_status from cost_record where id = '99999999-5555-5555-5555-555555555555';
  if v_status <> 'unmatched' then
    raise exception 'rejected duplicate was not restored: %', v_status;
  end if;
end
$$;

-- Unlinking restores the record and its cost.
delete from cost_record_link
where duplicate_cost_record_id = '88888888-8888-8888-8888-888888888888';

do $$
declare
  s record;
  v_status cost_status;
begin
  select * into s from job_cost_summary where job_id = '22222222-2222-2222-2222-222222222222';
  if s.known_material_cents <> 130000 then
    raise exception 'unlink did not restore the cost, known material %', s.known_material_cents;
  end if;
  select status into v_status from cost_record where id = '88888888-8888-8888-8888-888888888888';
  if v_status <> 'matched' then
    raise exception 'expected matched after unlink, got %', v_status;
  end if;
end
$$;

-- When only the duplicate carries job attribution, it moves to the survivor.
insert into cost_record_link (org_id, primary_cost_record_id, duplicate_cost_record_id,
                              confidence, detected_by)
values ('11111111-1111-1111-1111-111111111111',
        '99999999-1111-1111-1111-111111111111',
        '99999999-2222-2222-2222-222222222222', 0.93, 'auto');

do $$
declare
  s record;
  v_primary_status cost_status;
  v_duplicate_status cost_status;
  v_allocated bigint;
begin
  select * into s from job_cost_summary where job_id = '55555555-5555-5555-5555-555555555555';
  if s.known_material_cents <> 24500 then
    raise exception 'job attribution lost in merge, got %', s.known_material_cents;
  end if;

  select status, allocated_cents into v_primary_status, v_allocated
  from cost_record where id = '99999999-1111-1111-1111-111111111111';
  if v_primary_status <> 'matched' or v_allocated <> 4500 then
    raise exception 'survivor did not take the allocation: % / %', v_primary_status, v_allocated;
  end if;

  select status into v_duplicate_status
  from cost_record where id = '99999999-2222-2222-2222-222222222222';
  if v_duplicate_status <> 'superseded' then
    raise exception 'expected superseded duplicate, got %', v_duplicate_status;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Labour rate precedence: entry, then worker, then org default.
-- ---------------------------------------------------------------------------

update org set loaded_rate_cents = 5000
where id = '11111111-1111-1111-1111-111111111111';

insert into worker (id, org_id, source_provider, source_external_id, display_name, phone_e164)
values ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111',
        'jobber', 'gid://Jobber/User/7', 'Alice Crew', '+15550001111');

insert into time_entry (org_id, job_id, worker_id, source_provider, source_external_id,
                        work_date, minutes, status, ingest_key)
values ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222',
        'aaaaaaaa-0000-0000-0000-000000000001', 'jobber', 'gid://Jobber/TimeSheetEntry/11',
        current_date, 60, 'matched', 'jobber:tse:11');

do $$
declare s record;
begin
  select * into s from job_cost_summary where job_id = '22222222-2222-2222-2222-222222222222';
  if s.known_labour_cents <> 17000 then
    raise exception 'expected org rate fallback 5000, labour %', s.known_labour_cents;
  end if;
end
$$;

update worker set loaded_rate_cents = 6000
where id = 'aaaaaaaa-0000-0000-0000-000000000001';

do $$
declare s record;
begin
  select * into s from job_cost_summary where job_id = '22222222-2222-2222-2222-222222222222';
  if s.known_labour_cents <> 18000 then
    raise exception 'worker rate change did not reprice, labour %', s.known_labour_cents;
  end if;
end
$$;

insert into time_entry (org_id, job_id, worker_id, source_provider, source_external_id,
                        work_date, minutes, loaded_rate_cents, status, ingest_key)
values ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222',
        'aaaaaaaa-0000-0000-0000-000000000001', 'quickbooks', 'timeactivity-1',
        current_date, 60, 7000, 'matched', 'qbo:timeactivity:1');

do $$
declare s record;
begin
  select * into s from job_cost_summary where job_id = '22222222-2222-2222-2222-222222222222';
  if s.known_labour_cents <> 25000 then
    raise exception 'entry rate should win, labour %', s.known_labour_cents;
  end if;
end
$$;

-- Clearing the worker rate falls back to the org default, not to zero.
update worker set loaded_rate_cents = null
where id = 'aaaaaaaa-0000-0000-0000-000000000001';
update org set loaded_rate_cents = 5500
where id = '11111111-1111-1111-1111-111111111111';
select recompute_org_job_summaries('11111111-1111-1111-1111-111111111111');

do $$
declare s record;
begin
  select * into s from job_cost_summary where job_id = '22222222-2222-2222-2222-222222222222';
  if s.known_labour_cents <> 24500 then
    raise exception 'expected 12000 + 5500 + 7000, labour %', s.known_labour_cents;
  end if;
end
$$;

select 'invariants ok' as result;
rollback;
