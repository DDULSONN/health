begin;
set local lock_timeout = '3s';
set local statement_timeout = '15s';

alter table public.dating_paid_cards
  add column if not exists christmas_plan_2026 text
  check (christmas_plan_2026 in ('workout', 'coffee', 'dinner', 'undecided', 'date'));

-- Only the server may return plans, after the audience and time checks.
-- Existing table SELECT grants include future columns automatically. Retain
-- each role's prior columns (and grant option), without expanding access or
-- changing RLS, writes, or the service role's privileges.
do $$
declare
  previous_columns text;
  existing_grant record;
begin
  select string_agg(quote_ident(attname), ', ' order by attnum)
    into previous_columns
    from pg_attribute
   where attrelid = 'public.dating_paid_cards'::regclass
     and attnum > 0 and not attisdropped and attname <> 'christmas_plan_2026';

  for existing_grant in
    select r.rolname, a.is_grantable
      from pg_class c
      cross join lateral aclexplode(c.relacl) a
      join pg_roles r on r.oid = a.grantee
     where c.oid = 'public.dating_paid_cards'::regclass
       and r.rolname in ('anon', 'authenticated') and a.privilege_type = 'SELECT'
  loop
    execute format('revoke select on public.dating_paid_cards from %I', existing_grant.rolname);
    execute format('grant select (%s) on public.dating_paid_cards to %I%s',
      previous_columns, existing_grant.rolname,
      case when existing_grant.is_grantable then ' with grant option' else '' end);
  end loop;

  -- An inherited or PUBLIC grant would still expose the plan. Abort rather
  -- than changing unrelated privileges or leaving a readable column behind.
  if exists (
    select 1 from pg_roles r
     where r.rolname in ('anon', 'authenticated')
       and has_column_privilege(r.oid, 'public.dating_paid_cards'::regclass, 'christmas_plan_2026', 'SELECT')
  ) then
    raise exception 'Christmas plans require server-only SELECT access';
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
