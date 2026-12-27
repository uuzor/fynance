-- Demo seed: G&M Outdoor (landscaping install), matching the UX spec.
-- Re-runnable: deletes the demo org (cascading tenant rows) and rebuilds it.
-- Run as a superuser, e.g. `npm run db:seed`.
\set ON_ERROR_STOP on

begin;

-- Append-only guards block the cascade delete on re-runs; pause them for the reset.
alter table match_decision disable trigger user;
alter table audit_log disable trigger user;
delete from org where id = 'f1a2b3c4-0000-4000-8000-000000000001';
alter table match_decision enable trigger user;
alter table audit_log enable trigger user;

insert into org (id, name, timezone, currency, plan, loaded_rate_cents)
values ('f1a2b3c4-0000-4000-8000-000000000001', 'G&M Outdoor', 'America/Chicago', 'USD',
        'prototype', 4200);

-- Demo login password for both seeded accounts: demo1234
insert into app_user (id, email, name, password_hash) values
  ('f1a2b3c4-0000-4000-8000-000000000101', 'priya@gmoutdoor.test', 'Priya Raman',
   'scrypt$16384$8$1$v3mMJYh0LskJJbWipblXJg$Veuq8dGEs-golXsNb_yqACf10LzfrZjteMj3DA4cT28qhn_yZ48IjvEdWhrWx0EBao4U3sZcbR-IcQXuE3z2PQ'),
  ('f1a2b3c4-0000-4000-8000-000000000102', 'gabe@gmoutdoor.test',  'Gabe Mercer',
   'scrypt$16384$8$1$vUCm81cK051XsnUjVWJkcw$u1D4ydzV_xl-mYDbWC7p6JgQwNuJqNloWrvl2BjGfGKtJHgG1QvtZo7tYjoD1SsNndYnwLyoSyJ8yo5AmCHGow')
on conflict (id) do update set
  email = excluded.email,
  name = excluded.name,
  password_hash = excluded.password_hash;

insert into membership (org_id, user_id, role) values
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000101', 'office'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000102', 'owner');

-- A second, empty org so the org switcher is exercised in the demo fixture.
insert into org (id, name, timezone, currency, plan, loaded_rate_cents)
values ('f1a2b3c4-0000-4000-8000-000000000002', 'G&M Outdoor — Hill Country', 'America/Chicago', 'USD',
        'prototype', 4200)
on conflict (id) do update set name = excluded.name;

insert into membership (org_id, user_id, role) values
  ('f1a2b3c4-0000-4000-8000-000000000002', 'f1a2b3c4-0000-4000-8000-000000000101', 'office'),
  ('f1a2b3c4-0000-4000-8000-000000000002', 'f1a2b3c4-0000-4000-8000-000000000102', 'owner')
on conflict (org_id, user_id) do update set role = excluded.role;

insert into org_settings (
  org_id, duplicate_mode, duplicate_window_days, auto_propose_enabled,
  auto_propose_threshold, ask_threshold, unmatched_after_hours,
  receipt_required_above_cents, margin_deterioration_pct, quiet_hours_start,
  quiet_hours_end, reminders_per_day, write_off_mode, write_off_requires_reason,
  batch_mode, default_channel, updated_by
) values (
  'f1a2b3c4-0000-4000-8000-000000000001', 'confirm', 3, true,
  0.900, 0.550, 24, 5000, 80, '19:00', '07:00', 1, 'write_off', true,
  'manual', 'sms', 'f1a2b3c4-0000-4000-8000-000000000101'
);

insert into org_onboarding (
  org_id, employee_count, company_status, company_completed_at, jobber_status,
  quickbooks_status, whatsapp_status, team_status, completed_at
) values (
  'f1a2b3c4-0000-4000-8000-000000000001', 7, 'completed', now(), 'completed',
  'completed', 'skipped', 'completed', now()
);

-- Connections and sync history ------------------------------------------------
insert into connection (id, org_id, provider, external_account_id, display_name, status,
                        scopes, api_version, capabilities, connected_at, last_synced_at)
values
  ('f1a2b3c4-0000-4000-8000-000000000201', 'f1a2b3c4-0000-4000-8000-000000000001',
   'jobber', 'MQ==', 'G&M Outdoor (Jobber)', 'active',
   array['read_jobs', 'read_expenses', 'read_timesheets'], '2025-04-16',
   '{"expenses":true,"expenseWrite":false,"receiptAttach":false,"timeEntries":true}'::jsonb,
   now() - interval '40 days', now() - interval '12 seconds'),
  ('f1a2b3c4-0000-4000-8000-000000000202', 'f1a2b3c4-0000-4000-8000-000000000001',
   'quickbooks', 'realm-9130345', 'G&M Outdoor (QuickBooks)', 'active',
   array['com.intuit.quickbooks.accounting'], null,
   '{"expenses":true,"expenseWrite":true,"receiptAttach":true}'::jsonb,
   now() - interval '35 days', now() - interval '40 seconds');

insert into sync_run (id, org_id, connection_id, resource, mode, status, started_at,
                      finished_at, stats)
values
  ('f1a2b3c4-0000-4000-8000-000000000211', 'f1a2b3c4-0000-4000-8000-000000000001',
   'f1a2b3c4-0000-4000-8000-000000000201', 'jobs', 'backfill', 'succeeded',
   now() - interval '2 hours', now() - interval '119 minutes',
   '{"seen":6,"upserted":6,"failed":0}'::jsonb),
  ('f1a2b3c4-0000-4000-8000-000000000212', 'f1a2b3c4-0000-4000-8000-000000000001',
   'f1a2b3c4-0000-4000-8000-000000000201', 'expenses', 'incremental', 'succeeded',
   now() - interval '13 seconds', now() - interval '12 seconds',
   '{"seen":3,"upserted":3,"failed":0}'::jsonb),
  ('f1a2b3c4-0000-4000-8000-000000000213', 'f1a2b3c4-0000-4000-8000-000000000001',
   'f1a2b3c4-0000-4000-8000-000000000201', 'timesheets', 'incremental', 'succeeded',
   now() - interval '13 seconds', now() - interval '12 seconds',
   '{"seen":21,"upserted":21,"failed":0}'::jsonb);

-- Customers, properties, workers ----------------------------------------------
insert into customer (id, org_id, source_provider, source_external_id, display_name, email, phone)
values
  ('f1a2b3c4-0000-4000-8000-000000000301', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'client-johnson', 'Johnson Residence', 'johnson@example.test', '+15125550110'),
  ('f1a2b3c4-0000-4000-8000-000000000302', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'client-maple',   'Maple St Property',  'maple@example.test',   '+15125550111'),
  ('f1a2b3c4-0000-4000-8000-000000000303', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'client-willow',  'Willow Creek HOA',   'willow@example.test',  '+15125550112'),
  ('f1a2b3c4-0000-4000-8000-000000000304', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'client-cedar',   'Cedar Family',       'cedar@example.test',   '+15125550113'),
  ('f1a2b3c4-0000-4000-8000-000000000305', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'client-oak',     'Oak St Owner',       'oak@example.test',     '+15125550114'),
  ('f1a2b3c4-0000-4000-8000-000000000306', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'client-elm',     'Elm Drive Owner',    'elm@example.test',     '+15125550115');

insert into property (id, org_id, source_provider, source_external_id, customer_id,
                      line1, city, region, postal_code, country)
values
  ('f1a2b3c4-0000-4000-8000-000000000311', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'prop-johnson', 'f1a2b3c4-0000-4000-8000-000000000301', '18 Johnson Rd', 'Austin', 'TX', '78701', 'US'),
  ('f1a2b3c4-0000-4000-8000-000000000312', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'prop-maple',   'f1a2b3c4-0000-4000-8000-000000000302', '2100 Maple St', 'Austin', 'TX', '78702', 'US'),
  ('f1a2b3c4-0000-4000-8000-000000000313', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'prop-willow',  'f1a2b3c4-0000-4000-8000-000000000303', '9 Willow Creek Dr', 'Round Rock', 'TX', '78664', 'US'),
  ('f1a2b3c4-0000-4000-8000-000000000314', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'prop-cedar',   'f1a2b3c4-0000-4000-8000-000000000304', '44 Cedar Ln', 'Cedar Park', 'TX', '78613', 'US'),
  ('f1a2b3c4-0000-4000-8000-000000000315', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'prop-oak',     'f1a2b3c4-0000-4000-8000-000000000305', '77 Oak St', 'Austin', 'TX', '78704', 'US'),
  ('f1a2b3c4-0000-4000-8000-000000000316', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'prop-elm',     'f1a2b3c4-0000-4000-8000-000000000306', '12 Elm Dr', 'Pflugerville', 'TX', '78660', 'US');

insert into worker (id, org_id, source_provider, source_external_id, display_name,
                    is_active, loaded_rate_cents, phone_e164)
values
  ('f1a2b3c4-0000-4000-8000-000000000401', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'user-dana',   'Dana Ruiz',      true, 5200, '+15125550142'),
  ('f1a2b3c4-0000-4000-8000-000000000402', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'user-miguel', 'Miguel Santos',  true, 4800, '+15125550143'),
  ('f1a2b3c4-0000-4000-8000-000000000403', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'user-ray',    'Ray Whitfield',  true, 5000, '+15125550144'),
  ('f1a2b3c4-0000-4000-8000-000000000404', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'user-devon',  'Devon Price',    false, 4500, '+15125550145'),
  ('f1a2b3c4-0000-4000-8000-000000000405', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'user-luis',   'Luis Ortega',    true, 4300, '+15125550146'),
  ('f1a2b3c4-0000-4000-8000-000000000406', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'user-sam',    'Sam Okafor',     true, 4600, '+15125550147'),
  ('f1a2b3c4-0000-4000-8000-000000000407', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'user-tara',   'Tara Nguyen',    true, 4900, '+15125550148');

-- Jobs ------------------------------------------------------------------------
insert into job (id, org_id, source_provider, source_external_id, job_number, title,
                 display_name, reference, status, raw_status, job_type, customer_id,
                 property_id, start_at, end_at, completed_at, quoted_total_cents,
                 invoiced_total_cents, currency, source_updated_at)
values
  ('f1a2b3c4-0000-4000-8000-000000000501', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'job-1042', '1042', 'Johnson install',        'Johnson backyard install', '1042', 'in_progress', 'active', 'install', 'f1a2b3c4-0000-4000-8000-000000000301', 'f1a2b3c4-0000-4000-8000-000000000311', now() - interval '6 days', null, null, 1840000, 0, 'USD', now() - interval '2 hours'),
  ('f1a2b3c4-0000-4000-8000-000000000502', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'job-1050', '1050', 'Maple St hardscape',     'Maple St hardscape',       '1050', 'in_progress', 'active', 'install', 'f1a2b3c4-0000-4000-8000-000000000302', 'f1a2b3c4-0000-4000-8000-000000000312', now() - interval '2 days', null, null, 1400000, 0, 'USD', now() - interval '2 hours'),
  ('f1a2b3c4-0000-4000-8000-000000000503', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'job-1058', '1058', 'Willow Creek steps',     'Willow Creek steps',       '1058', 'scheduled', 'active', 'install', 'f1a2b3c4-0000-4000-8000-000000000303', 'f1a2b3c4-0000-4000-8000-000000000313', now() - interval '8 hours', null, null, 700000, 0, 'USD', now() - interval '2 hours'),
  ('f1a2b3c4-0000-4000-8000-000000000504', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'job-1061', '1061', 'Cedar fence',            'Cedar fence',              '1061', 'scheduled', 'active', 'install', 'f1a2b3c4-0000-4000-8000-000000000304', 'f1a2b3c4-0000-4000-8000-000000000314', now() + interval '2 days', null, null, 1500000, 0, 'USD', now() - interval '2 hours'),
  ('f1a2b3c4-0000-4000-8000-000000000505', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'job-1039', '1039', 'Oak St patio',           'Oak St patio',             '1039', 'completed', 'completed', 'install', 'f1a2b3c4-0000-4000-8000-000000000305', 'f1a2b3c4-0000-4000-8000-000000000315', now() - interval '30 days', now() - interval '20 days', now() - interval '20 days', 1050000, 1050000, 'USD', now() - interval '20 days'),
  ('f1a2b3c4-0000-4000-8000-000000000506', 'f1a2b3c4-0000-4000-8000-000000000001', 'jobber', 'job-1046', '1046', 'Elm driveway',           'Elm driveway',             '1046', 'completed', 'completed', 'install', 'f1a2b3c4-0000-4000-8000-000000000306', 'f1a2b3c4-0000-4000-8000-000000000316', now() - interval '45 days', now() - interval '35 days', now() - interval '35 days', 820000, 820000, 'USD', now() - interval '35 days');

-- Visits and crew -------------------------------------------------------------
insert into job_visit (id, org_id, job_id, source_provider, source_external_id,
                       start_at, end_at, status, property_id)
values
  ('f1a2b3c4-0000-4000-8000-000000000511', 'f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000501', 'jobber', 'visit-1042', now() - interval '5 hours', null, 'active', 'f1a2b3c4-0000-4000-8000-000000000311'),
  ('f1a2b3c4-0000-4000-8000-000000000512', 'f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000502', 'jobber', 'visit-1050', now() - interval '9 hours', now() - interval '1 hour', 'complete', 'f1a2b3c4-0000-4000-8000-000000000312'),
  ('f1a2b3c4-0000-4000-8000-000000000513', 'f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000503', 'jobber', 'visit-1058', now() - interval '8 hours', now() - interval '3 hours', 'complete', 'f1a2b3c4-0000-4000-8000-000000000313'),
  ('f1a2b3c4-0000-4000-8000-000000000514', 'f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000504', 'jobber', 'visit-1061', now() + interval '2 days', now() + interval '2 days 6 hours', 'scheduled', 'f1a2b3c4-0000-4000-8000-000000000314'),
  ('f1a2b3c4-0000-4000-8000-000000000515', 'f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000505', 'jobber', 'visit-1039', now() - interval '21 days', now() - interval '20 days', 'complete', 'f1a2b3c4-0000-4000-8000-000000000315'),
  ('f1a2b3c4-0000-4000-8000-000000000516', 'f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000506', 'jobber', 'visit-1046', now() - interval '36 days', now() - interval '35 days', 'complete', 'f1a2b3c4-0000-4000-8000-000000000316');

insert into visit_assignment (visit_id, worker_id, org_id) values
  ('f1a2b3c4-0000-4000-8000-000000000511', 'f1a2b3c4-0000-4000-8000-000000000401', 'f1a2b3c4-0000-4000-8000-000000000001'),
  ('f1a2b3c4-0000-4000-8000-000000000511', 'f1a2b3c4-0000-4000-8000-000000000403', 'f1a2b3c4-0000-4000-8000-000000000001'),
  ('f1a2b3c4-0000-4000-8000-000000000511', 'f1a2b3c4-0000-4000-8000-000000000402', 'f1a2b3c4-0000-4000-8000-000000000001'),
  ('f1a2b3c4-0000-4000-8000-000000000512', 'f1a2b3c4-0000-4000-8000-000000000401', 'f1a2b3c4-0000-4000-8000-000000000001'),
  ('f1a2b3c4-0000-4000-8000-000000000513', 'f1a2b3c4-0000-4000-8000-000000000402', 'f1a2b3c4-0000-4000-8000-000000000001'),
  ('f1a2b3c4-0000-4000-8000-000000000514', 'f1a2b3c4-0000-4000-8000-000000000401', 'f1a2b3c4-0000-4000-8000-000000000001'),
  ('f1a2b3c4-0000-4000-8000-000000000514', 'f1a2b3c4-0000-4000-8000-000000000402', 'f1a2b3c4-0000-4000-8000-000000000001');

insert into job_worker_day (org_id, job_id, worker_id, work_date, minutes, source) values
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000501', 'f1a2b3c4-0000-4000-8000-000000000401', current_date, 290, 'visit'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000501', 'f1a2b3c4-0000-4000-8000-000000000403', current_date, 300, 'visit'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000501', 'f1a2b3c4-0000-4000-8000-000000000402', current_date, 280, 'visit'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000502', 'f1a2b3c4-0000-4000-8000-000000000401', current_date, 360, 'visit'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000503', 'f1a2b3c4-0000-4000-8000-000000000402', current_date, 300, 'visit');

-- Estimates and change orders -------------------------------------------------
insert into estimate_line (org_id, job_id, source_provider, source_external_id, line_type,
                           description, quantity, unit, unit_cost_cents, total_cents, category)
values
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000501', 'jobber', 'el-1042-mat', 'material', 'Pavers, base and edging', 1, 'lot', 1120000, 1120000, 'hardscape'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000501', 'jobber', 'el-1042-lab', 'labour', 'Install crew', 1, 'lot', 720000, 720000, 'install'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000502', 'jobber', 'el-1050-mat', 'material', 'Wall block and caps', 1, 'lot', 860000, 860000, 'hardscape'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000502', 'jobber', 'el-1050-lab', 'labour', 'Install crew', 1, 'lot', 540000, 540000, 'install'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000503', 'jobber', 'el-1058-mat', 'material', 'Step treads and gravel', 1, 'lot', 420000, 420000, 'hardscape'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000503', 'jobber', 'el-1058-lab', 'labour', 'Install crew', 1, 'lot', 280000, 280000, 'install'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000504', 'jobber', 'el-1061-mat', 'material', 'Cedar boards and posts', 1, 'lot', 900000, 900000, 'fence'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000504', 'jobber', 'el-1061-lab', 'labour', 'Install crew', 1, 'lot', 600000, 600000, 'install'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000505', 'jobber', 'el-1039-mat', 'material', 'Patio stone', 1, 'lot', 640000, 640000, 'hardscape'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000505', 'jobber', 'el-1039-lab', 'labour', 'Install crew', 1, 'lot', 410000, 410000, 'install'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000506', 'jobber', 'el-1046-mat', 'material', 'Driveway pavers', 1, 'lot', 520000, 520000, 'hardscape'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000506', 'jobber', 'el-1046-lab', 'labour', 'Install crew', 1, 'lot', 300000, 300000, 'install');

insert into change_order (org_id, job_id, source_provider, number, description, amount_cents, status, approved_at)
values
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000501', 'jobber', 'CO-1042-1', 'Extra steps at the rear', 34000, 'draft', null),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000505', 'jobber', 'CO-1039-1', 'Drainage correction', 45000, 'approved', now() - interval '18 days');

-- Vendors ---------------------------------------------------------------------
insert into vendor (id, org_id, name, normalized_name, default_cost_type) values
  ('f1a2b3c4-0000-4000-8000-000000000601', 'f1a2b3c4-0000-4000-8000-000000000001', 'Home Depot',   'home depot',   'material'),
  ('f1a2b3c4-0000-4000-8000-000000000602', 'f1a2b3c4-0000-4000-8000-000000000001', 'Ace Hardware', 'ace hardware', 'material'),
  ('f1a2b3c4-0000-4000-8000-000000000603', 'f1a2b3c4-0000-4000-8000-000000000001', 'Ferguson',     'ferguson',     'material'),
  ('f1a2b3c4-0000-4000-8000-000000000604', 'f1a2b3c4-0000-4000-8000-000000000001', 'Site One',     'site one',     'material');

-- Labour ----------------------------------------------------------------------
insert into time_entry (org_id, job_id, worker_id, source_provider, source_external_id,
                        work_date, started_at, ended_at, minutes, bill_rate_cents,
                        loaded_rate_cents, status, ingest_key)
values
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000501', 'f1a2b3c4-0000-4000-8000-000000000403', 'jobber', 'ts-1042-ray', current_date, now() - interval '5 hours', now() - interval '10 minutes', 300, 8500, 5000, 'matched', 'jobber:timesheet:ts-1042-ray'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000501', 'f1a2b3c4-0000-4000-8000-000000000401', 'jobber', 'ts-1042-dana', current_date, now() - interval '5 hours', now() - interval '10 minutes', 290, 8800, 5200, 'matched', 'jobber:timesheet:ts-1042-dana'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000502', 'f1a2b3c4-0000-4000-8000-000000000401', 'jobber', 'ts-1050-dana', current_date, now() - interval '9 hours', now() - interval '1 hour', 360, 8800, 5200, 'matched', 'jobber:timesheet:ts-1050-dana'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000503', 'f1a2b3c4-0000-4000-8000-000000000402', 'jobber', 'ts-1058-miguel', current_date, now() - interval '8 hours', now() - interval '3 hours', 300, 8200, 4800, 'matched', 'jobber:timesheet:ts-1058-miguel'),
  ('f1a2b3c4-0000-4000-8000-000000000001', null, 'f1a2b3c4-0000-4000-8000-000000000403', 'jobber', 'ts-unmatched-ray', current_date, now() - interval '2 hours', now() - interval '1 hour', 45, 8500, 5000, 'unmatched', 'jobber:timesheet:ts-unmatched-ray'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000505', 'f1a2b3c4-0000-4000-8000-000000000401', 'jobber', 'ts-1039-dana', current_date - 20, now() - interval '21 days', now() - interval '20 days', 420, 8800, 5200, 'matched', 'jobber:timesheet:ts-1039-dana');

-- Five previous days on 1042 so labour is near its budget (pace story).
insert into time_entry (org_id, job_id, worker_id, source_provider, source_external_id,
                        work_date, minutes, loaded_rate_cents, status, ingest_key)
select
  'f1a2b3c4-0000-4000-8000-000000000001',
  'f1a2b3c4-0000-4000-8000-000000000501',
  w.id,
  'jobber',
  'seed-1042-' || w.id || '-' || d,
  current_date - d,
  480,
  w.rate,
  'matched',
  'jobber:timesheet:seed-1042-' || w.id || '-' || d
from (values
  ('f1a2b3c4-0000-4000-8000-000000000401'::uuid, 5200),
  ('f1a2b3c4-0000-4000-8000-000000000403'::uuid, 5000),
  ('f1a2b3c4-0000-4000-8000-000000000402'::uuid, 4800)
) as w(id, rate)
cross join generate_series(1, 5) as d;

-- Cost records ----------------------------------------------------------------
insert into cost_record (id, org_id, source, source_provider, source_external_id, cost_type,
                         status, amount_cents, currency, vendor_id, vendor_name_raw,
                         description, incurred_on, confidence, match_method, ingest_key)
values
  ('f1a2b3c4-0000-4000-8000-000000000701', 'f1a2b3c4-0000-4000-8000-000000000001', 'capture', null, null, 'material', 'unmatched', 48000, 'USD', 'f1a2b3c4-0000-4000-8000-000000000601', 'Home Depot', 'Lumber and fasteners', current_date, null, null, 'capture:sha256:home-depot-480'),
  ('f1a2b3c4-0000-4000-8000-000000000702', 'f1a2b3c4-0000-4000-8000-000000000001', 'capture', null, null, 'material', 'proposed', 9525, 'USD', 'f1a2b3c4-0000-4000-8000-000000000602', 'Ace Hardware', 'ace run for johnson', current_date - 5, 0.920, 'rules-v1', 'capture:sha256:ace-9525'),
  ('f1a2b3c4-0000-4000-8000-000000000703', 'f1a2b3c4-0000-4000-8000-000000000001', 'qbo', 'quickbooks', 'QBO-88102', 'material', 'proposed', 124000, 'USD', 'f1a2b3c4-0000-4000-8000-000000000603', 'Ferguson', 'Ferguson delivery — irrigation supplies', current_date - 11, 0.680, 'rules-v1', 'qbo:purchase:QBO-88102'),
  ('f1a2b3c4-0000-4000-8000-000000000704', 'f1a2b3c4-0000-4000-8000-000000000001', 'qbo', 'quickbooks', 'QBO-88190', 'material', 'unmatched', 4175, 'USD', 'f1a2b3c4-0000-4000-8000-000000000604', 'Site One', 'Site One — edging', current_date - 7, 0.810, 'rules-v1', 'qbo:purchase:QBO-88190'),
  ('f1a2b3c4-0000-4000-8000-000000000705', 'f1a2b3c4-0000-4000-8000-000000000001', 'qbo', 'quickbooks', 'QBO-88207', 'material', 'unmatched', 4175, 'USD', 'f1a2b3c4-0000-4000-8000-000000000604', 'Site One', 'Site One — card charge', current_date - 6, null, null, 'qbo:purchase:QBO-88207'),
  ('f1a2b3c4-0000-4000-8000-000000000706', 'f1a2b3c4-0000-4000-8000-000000000001', 'fsm', 'jobber', 'exp-9001', 'material', 'unmatched', 21240, 'USD', null, null, 'Supply run — no job reference', current_date - 3, null, null, 'jobber:expense:exp-9001'),
  ('f1a2b3c4-0000-4000-8000-000000000707', 'f1a2b3c4-0000-4000-8000-000000000001', 'qbo', 'quickbooks', 'QBO-88150', 'material', 'unmatched', 76000, 'USD', 'f1a2b3c4-0000-4000-8000-000000000601', 'Home Depot', 'Wall block delivery', current_date - 9, 0.740, 'rules-v1', 'qbo:purchase:QBO-88150'),
  ('f1a2b3c4-0000-4000-8000-000000000708', 'f1a2b3c4-0000-4000-8000-000000000001', 'capture', null, null, 'material', 'proposed', 31800, 'USD', null, null, 'three eighteen at willow creek for the steps', current_date, 0.620, 'rules-v1', 'capture:sha256:willow-voice-318'),
  ('f1a2b3c4-0000-4000-8000-000000000709', 'f1a2b3c4-0000-4000-8000-000000000001', 'qbo', 'quickbooks', 'QBO-88001', 'material', 'unmatched', 620000, 'USD', 'f1a2b3c4-0000-4000-8000-000000000601', 'Home Depot', 'Paver pallets and base', current_date - 6, null, null, 'qbo:purchase:QBO-88001'),
  ('f1a2b3c4-0000-4000-8000-000000000710', 'f1a2b3c4-0000-4000-8000-000000000001', 'qbo', 'quickbooks', 'QBO-88002', 'material', 'unmatched', 362000, 'USD', 'f1a2b3c4-0000-4000-8000-000000000601', 'Home Depot', 'Edging, sand and poly', current_date - 4, null, null, 'qbo:purchase:QBO-88002'),
  ('f1a2b3c4-0000-4000-8000-000000000711', 'f1a2b3c4-0000-4000-8000-000000000001', 'qbo', 'quickbooks', 'QBO-88003', 'material', 'unmatched', 640000, 'USD', 'f1a2b3c4-0000-4000-8000-000000000601', 'Home Depot', 'Patio stone and base', current_date - 21, null, null, 'qbo:purchase:QBO-88003'),
  ('f1a2b3c4-0000-4000-8000-000000000712', 'f1a2b3c4-0000-4000-8000-000000000001', 'qbo', 'quickbooks', 'QBO-88004', 'material', 'unmatched', 520000, 'USD', 'f1a2b3c4-0000-4000-8000-000000000601', 'Home Depot', 'Driveway pavers', current_date - 36, null, null, 'qbo:purchase:QBO-88004');

-- The alert fixture depends on age. Keep these two old enough to evaluate.
update cost_record set created_at = now() - interval '3 days'
 where id = 'f1a2b3c4-0000-4000-8000-000000000706';
update cost_record set created_at = now() - interval '9 days'
 where id = 'f1a2b3c4-0000-4000-8000-000000000707';

insert into cost_record_line (org_id, cost_record_id, line_no, description, quantity, unit,
                              unit_price_cents, amount_cents, category)
values
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000703', 1, 'Irrigation supplies', 1, 'lot', 124000, 124000, 'irrigation'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000707', 1, 'Wall block delivery', 1, 'lot', 76000, 76000, 'hardscape'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000709', 1, 'Paver pallets and base', 1, 'lot', 620000, 620000, 'hardscape'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000710', 1, 'Edging, sand and poly', 1, 'lot', 362000, 362000, 'hardscape');

insert into attachment (id, org_id, cost_record_id, source, storage_key, content_type,
                        size_bytes, sha256, extraction_status)
values
  ('f1a2b3c4-0000-4000-8000-000000000801', 'f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000702', 'capture', 'local:aa42f2dde040e2e9432a70911ce2616962732600635fc2cda618e83ea4721e25', 'image/png', 2172991, 'aa42f2dde040e2e9432a70911ce2616962732600635fc2cda618e83ea4721e25', 'uploaded'),
  ('f1a2b3c4-0000-4000-8000-000000000802', 'f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000703', 'qbo', 'local:0f1997e00ffe81bedc64d3149d7f29d4fea22815a2b7be98d499ca98539113e4', 'image/png', 2033469, '0f1997e00ffe81bedc64d3149d7f29d4fea22815a2b7be98d499ca98539113e4', 'uploaded'),
  ('f1a2b3c4-0000-4000-8000-000000000803', 'f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000704', 'capture', 'local:9c0c685176162743060245510c3ee0365cfdf902b42cc450ed3e91ed2ef9cbe3', 'image/png', 2451525, '9c0c685176162743060245510c3ee0365cfdf902b42cc450ed3e91ed2ef9cbe3', 'uploaded');

-- Allocations: a normal confirm is one row, a split would be several.
insert into cost_allocation (org_id, cost_record_id, job_id, amount_cents) values
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000701', 'f1a2b3c4-0000-4000-8000-000000000501', 48000),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000704', 'f1a2b3c4-0000-4000-8000-000000000503', 4175),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000707', 'f1a2b3c4-0000-4000-8000-000000000502', 76000),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000709', 'f1a2b3c4-0000-4000-8000-000000000501', 620000),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000710', 'f1a2b3c4-0000-4000-8000-000000000501', 362000),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000711', 'f1a2b3c4-0000-4000-8000-000000000505', 640000),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000712', 'f1a2b3c4-0000-4000-8000-000000000506', 520000);

-- The same Site One charge arrived twice; the pair waits for a person.
insert into cost_record_link (org_id, primary_cost_record_id, duplicate_cost_record_id,
                              link_type, state, confidence, detected_by)
values ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000704',
        'f1a2b3c4-0000-4000-8000-000000000705', 'same_expense', 'proposed', 0.900, 'auto');

-- Ranked candidates for the open items.
insert into match_candidate (org_id, cost_record_id, job_id, rank, score, signals, model_version)
values
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000702', 'f1a2b3c4-0000-4000-8000-000000000501', 1, 0.9200, '{"date":0.95,"crew":1,"category":0.4,"amount":0.70,"geo":0.5,"prior":0.5}', 'rules-v1'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000702', 'f1a2b3c4-0000-4000-8000-000000000502', 2, 0.4100, '{"date":0.05,"crew":0,"category":0.4,"amount":0.9,"geo":0.5,"prior":0.5}', 'rules-v1'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000703', 'f1a2b3c4-0000-4000-8000-000000000502', 1, 0.6800, '{"date":0.1,"crew":0,"category":0.9,"amount":0.8,"geo":0.5,"prior":0.5}', 'rules-v1'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000703', 'f1a2b3c4-0000-4000-8000-000000000501', 2, 0.4400, '{"date":0.1,"crew":0,"category":0.6,"amount":0.2,"geo":0.5,"prior":0.5}', 'rules-v1'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000708', 'f1a2b3c4-0000-4000-8000-000000000503', 1, 0.6200, '{"date":1,"crew":0.5,"category":0.2,"amount":0.8,"geo":0.5,"prior":0.5}', 'rules-v1'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000708', 'f1a2b3c4-0000-4000-8000-000000000504', 2, 0.3300, '{"date":0.1,"crew":0,"category":0.2,"amount":0.8,"geo":0.5,"prior":0.5}', 'rules-v1');

insert into match_decision (org_id, cost_record_id, action, chosen_job_id, allocations,
                            candidate_snapshot, features, model_version, decided_by_type)
values
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000701', 'confirm', 'f1a2b3c4-0000-4000-8000-000000000501', '[{"jobId":"f1a2b3c4-0000-4000-8000-000000000501","amountCents":48000}]'::jsonb, '[]'::jsonb, '{}'::jsonb, 'rules-v1', 'technician'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000704', 'confirm', 'f1a2b3c4-0000-4000-8000-000000000503', '[{"jobId":"f1a2b3c4-0000-4000-8000-000000000503","amountCents":4175}]'::jsonb, '[]'::jsonb, '{}'::jsonb, 'rules-v1', 'user'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000707', 'confirm', 'f1a2b3c4-0000-4000-8000-000000000502', '[{"jobId":"f1a2b3c4-0000-4000-8000-000000000502","amountCents":76000}]'::jsonb, '[]'::jsonb, '{}'::jsonb, 'rules-v1', 'user'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000709', 'confirm', 'f1a2b3c4-0000-4000-8000-000000000501', '[{"jobId":"f1a2b3c4-0000-4000-8000-000000000501","amountCents":620000}]'::jsonb, '[]'::jsonb, '{}'::jsonb, 'rules-v1', 'user'),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'f1a2b3c4-0000-4000-8000-000000000710', 'confirm', 'f1a2b3c4-0000-4000-8000-000000000501', '[{"jobId":"f1a2b3c4-0000-4000-8000-000000000501","amountCents":362000}]'::jsonb, '[]'::jsonb, '{}'::jsonb, 'rules-v1', 'user');

-- Channel threads --------------------------------------------------------------
insert into channel_message (id, org_id, channel, direction, external_id, worker_id,
                             from_number, to_number, body, media_count, media_refs,
                             cost_record_id, status, received_at)
values
  ('f1a2b3c4-0000-4000-8000-000000000901', 'f1a2b3c4-0000-4000-8000-000000000001', 'sms', 'inbound', 'SM-1', 'f1a2b3c4-0000-4000-8000-000000000403', '+15125550144', '+15125550100', 'ace run for johnson', 1, '[{"url":"/receipts/ace-hardware.png","contentType":"image/png"}]'::jsonb, 'f1a2b3c4-0000-4000-8000-000000000702', 'processed', now() - interval '5 days'),
  ('f1a2b3c4-0000-4000-8000-000000000902', 'f1a2b3c4-0000-4000-8000-000000000001', 'sms', 'outbound', 'SM-2', 'f1a2b3c4-0000-4000-8000-000000000403', '+15125550100', '+15125550144', 'Got $95.25 Ace Hardware. Johnson install? Reply Y or 2 for Maple St.', 0, '[]'::jsonb, 'f1a2b3c4-0000-4000-8000-000000000702', 'processed', now() - interval '5 days' + interval '1 minute'),
  ('f1a2b3c4-0000-4000-8000-000000000903', 'f1a2b3c4-0000-4000-8000-000000000001', 'sms', 'outbound', 'SM-3', 'f1a2b3c4-0000-4000-8000-000000000403', '+15125550100', '+15125550144', 'Ferguson delivery — 1042 Johnson or 1050 Maple St?', 0, '[]'::jsonb, 'f1a2b3c4-0000-4000-8000-000000000703', 'processed', now() - interval '11 days'),
  ('f1a2b3c4-0000-4000-8000-000000000904', 'f1a2b3c4-0000-4000-8000-000000000001', 'whatsapp', 'inbound', 'WA-1', 'f1a2b3c4-0000-4000-8000-000000000402', '+15125550143', '+15125550100', 'voice note 0:06 — "three eighteen at willow creek for the steps, here is the slip"', 1, '[{"url":"/receipts/site-one.png","contentType":"image/png"}]'::jsonb, 'f1a2b3c4-0000-4000-8000-000000000708', 'processed', now() - interval '2 hours'),
  ('f1a2b3c4-0000-4000-8000-000000000905', 'f1a2b3c4-0000-4000-8000-000000000001', 'whatsapp', 'outbound', 'WA-2', 'f1a2b3c4-0000-4000-8000-000000000402', '+15125550100', '+15125550143', 'Got the photo. What was the total?', 0, '[]'::jsonb, 'f1a2b3c4-0000-4000-8000-000000000708', 'processed', now() - interval '2 hours' + interval '1 minute'),
  ('f1a2b3c4-0000-4000-8000-000000000906', 'f1a2b3c4-0000-4000-8000-000000000001', 'whatsapp', 'inbound', 'WA-3', 'f1a2b3c4-0000-4000-8000-000000000401', '+15125550142', '+15125550100', 'home depot 480 for johnson', 0, '[]'::jsonb, 'f1a2b3c4-0000-4000-8000-000000000701', 'processed', now() - interval '3 hours'),
  ('f1a2b3c4-0000-4000-8000-000000000907', 'f1a2b3c4-0000-4000-8000-000000000001', 'whatsapp', 'outbound', 'WA-4', 'f1a2b3c4-0000-4000-8000-000000000401', '+15125550100', '+15125550142', 'Logged $480.00 to Johnson backyard install.', 0, '[]'::jsonb, 'f1a2b3c4-0000-4000-8000-000000000701', 'processed', now() - interval '3 hours' + interval '1 minute'),
  ('f1a2b3c4-0000-4000-8000-000000000908', 'f1a2b3c4-0000-4000-8000-000000000001', 'sms', 'inbound', 'SM-4', 'f1a2b3c4-0000-4000-8000-000000000404', '+15125550145', '+15125550100', 'STOP', 0, '[]'::jsonb, null, 'rejected', now() - interval '2 days');

insert into channel_pending_confirm (id, org_id, channel, worker_id, phone_e164,
                                     cost_record_id, state, candidates, created_at, expires_at)
values
  ('f1a2b3c4-0000-4000-8000-000000000911', 'f1a2b3c4-0000-4000-8000-000000000001', 'sms', 'f1a2b3c4-0000-4000-8000-000000000403', '+15125550144', 'f1a2b3c4-0000-4000-8000-000000000703', 'awaiting_job', '[{"jobId":"f1a2b3c4-0000-4000-8000-000000000502","title":"Maple St hardscape","score":0.68},{"jobId":"f1a2b3c4-0000-4000-8000-000000000501","title":"Johnson backyard install","score":0.44}]'::jsonb, now() - interval '1 hour', now() + interval '2 hours'),
  ('f1a2b3c4-0000-4000-8000-000000000912', 'f1a2b3c4-0000-4000-8000-000000000001', 'whatsapp', 'f1a2b3c4-0000-4000-8000-000000000402', '+15125550143', 'f1a2b3c4-0000-4000-8000-000000000708', 'awaiting_amount', '[]'::jsonb, now() - interval '2 hours', now() + interval '2 hours');

-- Owner flags ---------------------------------------------------------------
insert into owner_flag (id, org_id, job_id, body, created_by, created_at)
values
  ('f1a2b3c4-0000-4000-8000-000000000f01', 'f1a2b3c4-0000-4000-8000-000000000001',
   'f1a2b3c4-0000-4000-8000-000000000501',
   'Extra steps at the rear — requested on site, bill it', 'f1a2b3c4-0000-4000-8000-000000000102',
   now() - interval '12 minutes');

-- Alerts ----------------------------------------------------------------------
insert into alert (id, org_id, type, severity, state, job_id, cost_record_id, dedupe_key,
                   title, detail, first_seen_at, last_seen_at)
values
  ('f1a2b3c4-0000-4000-8000-000000000a01', 'f1a2b3c4-0000-4000-8000-000000000001', 'unmatched_expense', 'high', 'open', null, 'f1a2b3c4-0000-4000-8000-000000000706', 'unmatched:cost:f1a2b3c4-0000-4000-8000-000000000706', 'Supply run has no job', '{"summary":"$212.40 entered 3 days ago with no job link.","evidence":["$212.40 on the Jobber expense","No linked job","Older than 24 hours"],"action":"match_to_job"}'::jsonb, now() - interval '3 days', now() - interval '1 hour'),
  ('f1a2b3c4-0000-4000-8000-000000000a02', 'f1a2b3c4-0000-4000-8000-000000000001', 'missing_receipt', 'medium', 'open', 'f1a2b3c4-0000-4000-8000-000000000502', 'f1a2b3c4-0000-4000-8000-000000000707', 'receipt:cost:f1a2b3c4-0000-4000-8000-000000000707', 'No receipt for the $760 Home Depot purchase', '{"summary":"A QuickBooks purchase above the $50 receipt threshold has no photo.","evidence":["$760.00 from QuickBooks purchase QBO-88150","Matched to 1050 Maple St","No attachment on file"],"action":"request_receipt"}'::jsonb, now() - interval '9 days', now() - interval '2 hours'),
  ('f1a2b3c4-0000-4000-8000-000000000a03', 'f1a2b3c4-0000-4000-8000-000000000001', 'margin_deterioration', 'high', 'open', 'f1a2b3c4-0000-4000-8000-000000000501', null, 'margin:job:f1a2b3c4-0000-4000-8000-000000000501', 'Material is 92% spent while the job is 40% scheduled', '{"summary":"Recorded material has passed the 80% threshold set in settings.","evidence":["$10,300 known material against an $11,200 budget","6 of 15 scheduled days complete","No approved change order for the extra steps"],"action":"review_job"}'::jsonb, now() - interval '1 day', now() - interval '30 minutes'),
  ('f1a2b3c4-0000-4000-8000-000000000a04', 'f1a2b3c4-0000-4000-8000-000000000001', 'unbilled_extra', 'medium', 'open', 'f1a2b3c4-0000-4000-8000-000000000501', null, 'extra:job:f1a2b3c4-0000-4000-8000-000000000501', 'Extra steps at the rear are not on a change order', '{"summary":"Labour and material logged after the quote with no approved change order.","evidence":["CO-1042-1 is still a draft for $340","18 extra crew hours logged this week","Jobber invoice line does not include the steps"],"action":"draft_change_order"}'::jsonb, now() - interval '2 days', now() - interval '4 hours'),
  ('f1a2b3c4-0000-4000-8000-000000000a05', 'f1a2b3c4-0000-4000-8000-000000000001', 'duplicate', 'low', 'open', 'f1a2b3c4-0000-4000-8000-000000000503', 'f1a2b3c4-0000-4000-8000-000000000705', 'duplicate:link:f1a2b3c4-0000-4000-8000-000000000704:f1a2b3c4-0000-4000-8000-000000000705', 'Possible duplicate: Site One $41.75', '{"summary":"Two QuickBooks charges with the same vendor and amount, one day apart.","evidence":["QBO-88190 on 19 Dec, matched to 1058","QBO-88207 on 20 Dec, no receipt","Duplicate mode is set to confirm"],"action":"confirm_duplicate"}'::jsonb, now() - interval '6 days', now() - interval '1 day');

-- Audit trail ----------------------------------------------------------------
insert into audit_log (org_id, actor_type, action, entity_type, entity_id, before, after)
values
  ('f1a2b3c4-0000-4000-8000-000000000001', 'technician', 'cost_record.confirm', 'cost_record', 'f1a2b3c4-0000-4000-8000-000000000701', '{}'::jsonb, '{"jobId":"f1a2b3c4-0000-4000-8000-000000000501"}'::jsonb),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'user', 'cost_record.confirm', 'cost_record', 'f1a2b3c4-0000-4000-8000-000000000707', '{}'::jsonb, '{"jobId":"f1a2b3c4-0000-4000-8000-000000000502"}'::jsonb),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'system', 'cost_record_link.propose', 'cost_record', 'f1a2b3c4-0000-4000-8000-000000000705', '{}'::jsonb, '{"primaryCostRecordId":"f1a2b3c4-0000-4000-8000-000000000704","state":"proposed"}'::jsonb),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'user', 'job.rename', 'job', 'f1a2b3c4-0000-4000-8000-000000000501', '{"display_name":null}'::jsonb, '{"display_name":"Johnson backyard install","reference":"1042"}'::jsonb),
  ('f1a2b3c4-0000-4000-8000-000000000001', 'user', 'org_settings.update', 'org_settings', 'f1a2b3c4-0000-4000-8000-000000000001', '{"duplicateMode":"auto"}'::jsonb, '{"duplicateMode":"confirm"}'::jsonb);

-- Refresh every summary now that estimates, labour, allocations and candidates exist.
select recompute_job_cost_summary(id) from job where org_id = 'f1a2b3c4-0000-4000-8000-000000000001';

commit;
