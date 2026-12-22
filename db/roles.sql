-- Application role for the API. It must not own the tables, otherwise
-- row level security policies would be bypassed (FORCE only covers the owner
-- for non-superusers, and ownership is still a sharp edge to avoid).

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'tradeledger_app') then
    create role tradeledger_app login password 'change-me';
  end if;
end
$$;

grant usage on schema public to tradeledger_app;
grant select, insert, update, delete on all tables in schema public to tradeledger_app;
grant usage, select on all sequences in schema public to tradeledger_app;

alter default privileges in schema public
  grant select, insert, update, delete on tables to tradeledger_app;
alter default privileges in schema public
  grant usage, select on sequences to tradeledger_app;
