-- Signup measurement only. No new triggers on authentication or profile writes.
begin;
set local lock_timeout='750ms';
set local statement_timeout='8s';
create schema signup_measure_v1;
revoke all on schema signup_measure_v1 from public, anon, authenticated, service_role;
create table signup_measure_v1.window_start (opened timestamptz primary key default clock_timestamp());
insert into signup_measure_v1.window_start default values;
create table signup_measure_v1.choice (
  subject uuid primary key references public.profiles(user_id) on delete cascade,
  selected timestamptz not null,
  confirmed timestamptz not null check(confirmed >= selected),
  version text not null default 'signup-v1' check(version='signup-v1')
);
create table signup_measure_v1.spent (ticket uuid primary key, expiry timestamptz not null);
alter table signup_measure_v1.window_start enable row level security;
alter table signup_measure_v1.choice enable row level security;
alter table signup_measure_v1.spent enable row level security;
revoke all on all tables in schema signup_measure_v1 from public, anon, authenticated, service_role;

create function public.gym_signup_measure_claim_v1(member uuid, receipt uuid, issued_ms bigint) returns boolean
language plpgsql security definer set search_path=pg_catalog,pg_temp as $body$
declare
  ts timestamptz := clock_timestamp();
  issued timestamptz;
  verified timestamptz;
begin
  if member is null or receipt is null or issued_ms is null or issued_ms < 1 or issued_ms > extract(epoch from ts)*1000 then return false; end if;
  issued := to_timestamp(issued_ms / 1000.0);
  if issued <= ts-interval '24 hours' or issued < (select opened from signup_measure_v1.window_start) then return false; end if;
  select u.email_confirmed_at into verified from auth.users u
    join public.profiles p on p.user_id=u.id
    where u.id=member and u.created_at between issued and issued+interval '30 minutes'
      and u.email_confirmed_at between u.created_at and ts
      and u.deleted_at is null and not coalesce(u.is_anonymous,false)
      and (u.banned_until is null or u.banned_until<=ts)
      and p.role='user' and not coalesce(p.is_banned,false);
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('signup-measure-v1:'||member::text,0));
  insert into signup_measure_v1.spent values(receipt,issued+interval '24 hours') on conflict do nothing;
  if not found then return false; end if;
  insert into signup_measure_v1.choice(subject,selected,confirmed) values(member,issued,verified)
    on conflict do nothing;
  return found;
end $body$;

create function public.gym_signup_measure_pref_v1(member uuid, decision text) returns text
language plpgsql security definer set search_path=pg_catalog,pg_temp as $body$
begin
  if member is null or decision is null or decision not in ('status','withdraw') then return 'hidden'; end if;
  if decision='withdraw' then
    perform pg_advisory_xact_lock(hashtextextended('signup-measure-v1:'||member::text,0));
    delete from signup_measure_v1.choice where subject=member;
    return 'withdrawn';
  end if;
  if exists(select from signup_measure_v1.choice c join auth.users u on u.id=c.subject
    where c.subject=member and c.confirmed+interval '7 days'>now() and u.deleted_at is null) then return 'active'; end if;
  return 'hidden';
end $body$;

create function public.gym_signup_measure_expire_v1() returns boolean
language plpgsql security definer set search_path=pg_catalog,pg_temp as $body$
begin
  delete from signup_measure_v1.choice c where c.confirmed+interval '7 days'<=now()
    or not exists(select from auth.users u where u.id=c.subject and u.deleted_at is null);
  delete from signup_measure_v1.spent where expiry<=now();
  return true;
end $body$;

-- One account, at most one first profile. No copies of member content or identifiers in reports.
create function public.gym_signup_measure_totals_v1() returns table(opted_in bigint, with_profile bigint)
language sql stable security definer set search_path=pg_catalog,pg_temp as $body$
  select count(*), count(*) filter (where
    exists(select from public.dating_cards d where d.owner_user_id=c.subject and d.created_at between c.confirmed and now())
    or exists(select from public.dating_1on1_cards d where d.user_id=c.subject and d.created_at between c.confirmed and now()))
  from signup_measure_v1.choice c
    join auth.users u on u.id=c.subject join public.profiles p on p.user_id=c.subject
    where c.confirmed+interval '7 days'>now() and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<=now()) and p.role='user' and not coalesce(p.is_banned,false);
$body$;
revoke all on function public.gym_signup_measure_claim_v1(uuid,uuid,bigint), public.gym_signup_measure_pref_v1(uuid,text), public.gym_signup_measure_expire_v1(), public.gym_signup_measure_totals_v1() from public,anon,authenticated;
grant execute on function public.gym_signup_measure_claim_v1(uuid,uuid,bigint), public.gym_signup_measure_pref_v1(uuid,text), public.gym_signup_measure_expire_v1(), public.gym_signup_measure_totals_v1() to service_role;
do $check$
begin
  if (select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'gym_signup_measure%' and not has_function_privilege('anon',p.oid,'execute') and not has_function_privilege('authenticated',p.oid,'execute') and has_function_privilege('service_role',p.oid,'execute')) <> 4 then raise exception 'unexpected grants'; end if;
  if public.gym_signup_measure_claim_v1(null,null,null) or public.gym_signup_measure_pref_v1(null,'status')<>'hidden' or not public.gym_signup_measure_expire_v1() or (select opted_in from public.gym_signup_measure_totals_v1())<>0 then raise exception 'unexpected initial state'; end if;
end $check$;
notify pgrst, 'reload schema';
commit;
select 'signup_measure_v1' as installed, (select count(*) from signup_measure_v1.choice) as initial_choices;
