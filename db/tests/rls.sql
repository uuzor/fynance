-- Tenant isolation checks. Run after db/schema.sql and db/roles.sql.
-- Usage: psql -v ON_ERROR_STOP=1 -d <db> -f db/tests/rls.sql

\set ON_ERROR_STOP on

begin;

insert into org (id, name) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Org A'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Org B');

insert into job (org_id, source_provider, source_external_id, title) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'jobber', 'job-a', 'Job A'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'jobber', 'job-b', 'Job B');

insert into cost_record (org_id, source, cost_type, amount_cents, incurred_on, ingest_key) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'capture', 'material', 1000, current_date, 'a:1'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'capture', 'material', 2000, current_date, 'b:1');

insert into worker (org_id, source_provider, source_external_id, display_name, phone_e164) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'jobber', 'user-a', 'Alice', '+15550000001'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'jobber', 'user-b', 'Bob', '+15550000002');

insert into channel_message (org_id, channel, direction, external_id, from_number, body) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'sms', 'inbound', 'SM-A', '+15550000001', 'receipt'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'sms', 'inbound', 'SM-B', '+15550000002', 'receipt');

set local role tradeledger_app;
set local app.org_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

do $$
declare v_jobs int;
        v_costs int;
        v_review int;
        v_orgs int;
        v_workers int;
        v_messages int;
begin
  select count(*) into v_jobs from job;
  if v_jobs <> 1 then
    raise exception 'expected 1 visible job, got %', v_jobs;
  end if;

  select count(*) into v_costs from cost_record;
  if v_costs <> 1 then
    raise exception 'expected 1 visible cost record, got %', v_costs;
  end if;

  select count(*) into v_review from review_item;
  if v_review <> 1 then
    raise exception 'expected 1 visible review item, got %', v_review;
  end if;

  select count(*) into v_orgs from org;
  if v_orgs <> 1 then
    raise exception 'expected 1 visible org, got %', v_orgs;
  end if;

  select count(*) into v_workers from worker;
  if v_workers <> 1 then
    raise exception 'expected 1 visible worker, got %', v_workers;
  end if;

  select count(*) into v_messages from channel_message;
  if v_messages <> 1 then
    raise exception 'expected 1 visible channel message, got %', v_messages;
  end if;

  if exists (select 1 from job where title = 'Job B') then
    raise exception 'other tenant job is visible';
  end if;
end
$$;

-- Writing into another tenant must be blocked by the policy.
do $$
begin
  begin
    insert into job (org_id, source_provider, source_external_id, title)
    values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'jobber', 'job-c', 'Sneaky');
    raise exception 'cross-tenant insert was allowed';
  exception
    when insufficient_privilege then null;
  end;
end
$$;

-- Updating another tenant's row silently affects nothing.
update job set title = 'hijacked' where title = 'Job B';

do $$
declare v_count int;
begin
  reset role;
  select count(*) into v_count from job where title = 'hijacked';
  if v_count <> 0 then
    raise exception 'cross-tenant update was applied';
  end if;
end
$$;

rollback;

-- Default deny: no org in the session means no rows.
begin;

set local role tradeledger_app;
set local app.org_id = '';

do $$
declare v_jobs int;
begin
  select count(*) into v_jobs from job;
  if v_jobs <> 0 then
    raise exception 'expected default deny, got % rows', v_jobs;
  end if;
end
$$;

rollback;

-- Sender lookup is the one deliberate cross-tenant read, and it is opt-in.
begin;

insert into org (id, name) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Org A'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Org B');

insert into worker (org_id, source_provider, source_external_id, display_name, phone_e164) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'jobber', 'user-a', 'Alice', '+15550000001'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'jobber', 'user-b', 'Bob', '+15550000002');

insert into connection (org_id, provider, external_account_id, display_name, status) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'jobber', 'acct-a', 'Acme A', 'active'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'jobber', 'acct-b', 'Acme B', 'active');

set local role tradeledger_app;

do $$
declare v_workers int;
begin
  select count(*) into v_workers from worker;
  if v_workers <> 0 then
    raise exception 'worker lookup leaked without the opt-in flag: % rows', v_workers;
  end if;
end
$$;

select set_config('app.channel_lookup', 'on', true);

do $$
declare v_workers int;
begin
  select count(*) into v_workers from worker
   where phone_e164 in ('+15550000001', '+15550000002');
  if v_workers <> 2 then
    raise exception 'expected both workers during sender lookup, got %', v_workers;
  end if;

  begin
    insert into worker (org_id, source_provider, source_external_id, display_name)
    values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'jobber', 'user-c', 'Mallory');
    raise exception 'sender lookup must not grant writes';
  exception
    when insufficient_privilege then null;
  end;
end
$$;

rollback;

-- Webhook intake resolves a provider account id to an org, read-only.
begin;

insert into org (id, name) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Org A'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Org B');

insert into connection (org_id, provider, external_account_id, display_name, status) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'jobber', 'acct-a', 'Acme A', 'active'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'jobber', 'acct-b', 'Acme B', 'active');

set local role tradeledger_app;

do $$
declare v_connections int;
begin
  select count(*) into v_connections from connection;
  if v_connections <> 0 then
    raise exception 'connection lookup leaked without the opt-in flag: % rows', v_connections;
  end if;
end
$$;

select set_config('app.webhook_intake', 'on', true);

do $$
declare v_connections int;
begin
  select count(*) into v_connections from connection
   where external_account_id in ('acct-a', 'acct-b');
  if v_connections <> 2 then
    raise exception 'expected both connections during intake, got %', v_connections;
  end if;

  -- The policy is SELECT only, so a write matches no rows.
  update connection set display_name = 'hijacked';
  if found then
    raise exception 'webhook intake must not grant writes';
  end if;
end
$$;

rollback;

select 'rls ok' as result;
