-- Requires signup_measurement.sql. No triggers on authentication or profile writes.
-- The server verifies the separate signed Meta choice before calling this RPC.
-- A claim records one permitted attempt, not the outcome of any external request.
begin;
set local lock_timeout='750ms';
set local statement_timeout='8s';

create table signup_measure_v1.meta_registration (
  subject uuid primary key references public.profiles(user_id) on delete cascade,
  ticket uuid not null unique,
  selected timestamptz not null,
  claimed timestamptz not null default clock_timestamp() check (claimed >= selected),
  version text not null default 'meta-registration-v1' check (version='meta-registration-v1')
);
alter table signup_measure_v1.meta_registration enable row level security;
revoke all on signup_measure_v1.meta_registration from public, anon, authenticated, service_role;

create function public.gym_meta_registration_claim_v1(member uuid, receipt uuid, issued_ms bigint)
returns boolean language plpgsql security definer set search_path=pg_catalog,pg_temp as $body$
declare
  ts timestamptz := clock_timestamp();
  issued timestamptz;
begin
  if member is null or receipt is null or member=receipt
    or receipt::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or issued_ms is null or issued_ms < 1 or issued_ms > extract(epoch from ts)*1000
    then return false;
  end if;
  issued := to_timestamp(issued_ms / 1000.0);
  if issued <= ts-interval '24 hours'
    or not exists(select from signup_measure_v1.window_start w where w.opened<=issued)
    then return false;
  end if;

  -- Both unique indexes participate in the same insert, including under concurrent retries.
  insert into signup_measure_v1.meta_registration(subject,ticket,selected)
    select u.id, receipt, issued from auth.users u
      join public.profiles p on p.user_id=u.id
      where u.id=member and u.created_at between issued and issued+interval '30 minutes'
        and u.email_confirmed_at between u.created_at and ts
        and u.deleted_at is null and not coalesce(u.is_anonymous,false)
        and (u.banned_until is null or u.banned_until<=ts)
        and p.role='user' and not coalesce(p.is_banned,false)
    on conflict do nothing;
  return found;
end $body$;

create or replace function public.gym_signup_measure_expire_v1() returns boolean
language plpgsql security definer set search_path=pg_catalog,pg_temp as $body$
begin
  delete from signup_measure_v1.choice c where c.confirmed+interval '7 days'<=now()
    or not exists(select from auth.users u where u.id=c.subject and u.deleted_at is null);
  delete from signup_measure_v1.spent where expiry<=now();
  delete from signup_measure_v1.meta_registration m where m.claimed+interval '24 hours'<=now()
    or not exists(select from auth.users u where u.id=m.subject and u.deleted_at is null);
  return true;
end $body$;

revoke all on function public.gym_meta_registration_claim_v1(uuid,uuid,bigint),
  public.gym_signup_measure_expire_v1() from public, anon, authenticated;
grant execute on function public.gym_meta_registration_claim_v1(uuid,uuid,bigint),
  public.gym_signup_measure_expire_v1() to service_role;
do $check$
begin
  if (select count(*) from pg_proc p where p.oid in (
    'public.gym_meta_registration_claim_v1(uuid,uuid,bigint)'::regprocedure,
    'public.gym_signup_measure_expire_v1()'::regprocedure)
    and not has_function_privilege('anon',p.oid,'execute')
    and not has_function_privilege('authenticated',p.oid,'execute')
    and has_function_privilege('service_role',p.oid,'execute')) <> 2
    then raise exception 'unexpected registration grants';
  end if;
end $check$;
notify pgrst, 'reload schema';
commit;
