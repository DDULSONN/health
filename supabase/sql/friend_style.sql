-- Run as a reviewed feature script, like onboarding_funnel.sql. No writes to dating tables.
begin;
create table if not exists public.friend_style_tests (
  id uuid primary key, owner_hash text unique not null, creator_hash text not null,
  nickname text not null check (char_length(nickname) between 2 and 12),
  answers smallint[] not null, stopped boolean not null default false,
  created_at timestamptz not null default now(),
  check (array_ndims(answers)=1 and array_lower(answers,1)=1 and cardinality(answers)=6
    and array_position(answers,null) is null and answers[1] between 0 and 1 and 0 <= all(answers) and 4 > all(answers))
);
create table if not exists public.friend_style_votes (
  test_id uuid not null references public.friend_style_tests(id) on delete cascade,
  voter_hash text not null, answers smallint[] not null, primary key(test_id,voter_hash),
  check (array_ndims(answers)=1 and array_lower(answers,1)=1 and cardinality(answers)=6
    and array_position(answers,null) is null and answers[1] between 0 and 1 and 0 <= all(answers) and 4 > all(answers))
);
-- Short-lived anti-replay challenges; no responses or personal data.
create table if not exists public.friend_style_attempts (
  nonce uuid primary key default gen_random_uuid(), viewer_hash text not null,
  test_id uuid references public.friend_style_tests(id) on delete cascade,
  started_at timestamptz not null default clock_timestamp()
);
create index if not exists friend_style_attempt_expiry on public.friend_style_attempts(started_at);
create index if not exists friend_style_attempt_test on public.friend_style_attempts(test_id);
-- No test IDs, choices, raw IPs or nicknames in analytics.
create table if not exists public.friend_style_daily (
  day date not null, event text not null, total bigint not null default 1, primary key(day,event)
);
create table if not exists public.friend_style_arrivals (
  browser_hash text primary key, first_at timestamptz not null default now(), is_new boolean not null,
  user_id uuid unique references public.profiles(user_id) on delete cascade, joined_at timestamptz
);
create index if not exists friend_style_arrival_date on public.friend_style_arrivals(first_at);
do $$
declare t text;
begin
  foreach t in array array['friend_style_tests','friend_style_votes','friend_style_attempts','friend_style_daily','friend_style_arrivals']
  loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant select, insert, update, delete on public.%I to service_role',t);
  end loop;
end $$;

create or replace function public.friend_style_action(
  p_action text, p_id uuid default null, p_viewer text default null, p_owner text default null,
  p_nonce uuid default null, p_name text default null, p_answers smallint[] default null,
  p_channel text default null, p_browser text default null, p_fresh boolean default false,
  p_user uuid default null, p_joined timestamptz default null
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  t public.friend_style_tests%rowtype;
  n uuid;
  event_name text;
  result jsonb := '{"ok":true}'::jsonb;
  today date := (now() at time zone 'Asia/Seoul')::date;
begin
  if p_action='signup' then
    -- p_user and p_joined come exclusively from a verified auth.getUser(), not client fields.
    update public.friend_style_arrivals set user_id=p_user, joined_at=p_joined
    where browser_hash=p_browser and user_id is null and p_user is not null
      and p_joined between first_at and first_at + interval '30 days'
      and p_joined <= now() and not exists(select 1 from public.friend_style_arrivals where user_id=p_user);
    return result;
  end if;
  if p_action in ('manage','stop','delete','share') then
    select * into t from public.friend_style_tests where owner_hash=p_owner for update;
    if not found then return '{"code":"missing"}'; end if;
    if p_action='delete' then
      delete from public.friend_style_tests where id=t.id;
      return result;
    elsif p_action='stop' then
      update public.friend_style_tests set stopped=true where id=t.id;
      delete from public.friend_style_attempts where test_id=t.id;
      return result;
    elsif p_action='manage' then
      return jsonb_build_object('id',t.id,'nickname',t.nickname,'answers',t.answers,'stopped',t.stopped,
        'votes',coalesce((select jsonb_agg(answers) from public.friend_style_votes where test_id=t.id),'[]'::jsonb));
    end if;
    if t.stopped or p_channel is null or p_channel not in ('copy','kakao','mobile','story') then return '{"code":"closed"}'; end if;
    event_name := 'share_' || p_channel;
  elsif p_action in ('start','visit','vote','create') then
    if p_action='create' then
      select id into n from public.friend_style_tests where owner_hash=p_owner;
      if found then return jsonb_build_object('id',n); end if;
    elsif p_id is not null then
      select * into t from public.friend_style_tests where id=p_id for update;
      if not found or t.stopped then return '{"code":"closed"}'; end if;
      if t.creator_hash=p_viewer then return '{"code":"self"}'; end if;
      if exists(select 1 from public.friend_style_votes where test_id=p_id and voter_hash=p_viewer) then
        return '{"code":"duplicate"}';
      end if;
      if (select count(*) from public.friend_style_votes where test_id=p_id)>=500 then return '{"code":"full"}'; end if;
    elsif p_action <> 'start' then return '{"code":"missing"}';
    end if;
    if p_action='visit' then
      delete from public.friend_style_arrivals where first_at < now() - interval '90 days';
      insert into public.friend_style_arrivals(browser_hash,is_new) values (p_browser,p_fresh)
      on conflict do nothing;
      event_name := 'visit';
    elsif p_action='start' then
      delete from public.friend_style_attempts where started_at < now() - interval '1 hour';
      if (select count(*) from public.friend_style_attempts where viewer_hash=p_viewer) >= 12 then
        return '{"code":"limit"}';
      end if;
      insert into public.friend_style_attempts(viewer_hash,test_id) values (p_viewer,p_id) returning nonce into n;
      result := jsonb_build_object('nonce',n);
      event_name := case when p_id is null then 'start' else 'friend_start' end;
    else
      delete from public.friend_style_attempts where nonce=p_nonce and viewer_hash=p_viewer
        and test_id is not distinct from t.id
        and started_at between now() - interval '1 hour' and clock_timestamp() - interval '1500 milliseconds';
      if not found then return '{"code":"challenge"}'; end if;
      if p_action='create' then
        insert into public.friend_style_tests(id,owner_hash,creator_hash,nickname,answers)
          values(p_id,p_owner,p_browser,p_name,p_answers);
        result := jsonb_build_object('id',p_id);
        event_name := 'create';
        insert into public.friend_style_daily(day,event) values(today,'link')
          on conflict(day,event) do update set total=friend_style_daily.total+1;
      else
        insert into public.friend_style_votes(test_id,voter_hash,answers) values(p_id,p_viewer,p_answers);
        event_name := 'vote';
      end if;
    end if;
  else
    return '{"code":"invalid"}';
  end if;
  insert into public.friend_style_daily(day,event) values(today,event_name)
    on conflict(day,event) do update set total=friend_style_daily.total+1;
  return result;
end $$;
revoke all on function public.friend_style_action(text,uuid,text,text,uuid,text,smallint[],text,text,boolean,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.friend_style_action(text,uuid,text,text,uuid,text,smallint[],text,text,boolean,uuid,timestamptz) to service_role;

create or replace function public.admin_friend_style_summary(p_days integer)
returns jsonb language sql stable security invoker set search_path='' as $$
  with bounds as (
    select (now() at time zone 'Asia/Seoul')::date - (case when p_days in (1,7,30) then p_days else 7 end - 1) as since
  ), totals as (
    select event,sum(total) as qty from public.friend_style_daily,bounds where day>=since group by event
  ), cohort as (
    select a.is_new,p.user_id from public.friend_style_arrivals a
      left join public.profiles p on p.user_id=a.user_id and p.role <> 'admin'
      cross join bounds where a.first_at >= (since::timestamp at time zone 'Asia/Seoul')
  )
  select coalesce((select jsonb_object_agg(event,qty) from totals),'{}'::jsonb) ||
    jsonb_build_object(
      'visitors',count(*),'fresh',count(*) filter(where c.is_new),'signups',count(c.user_id),
      'profiles',count(*) filter(where c.user_id is not null and (
        exists(select 1 from public.dating_cards d where d.owner_user_id=c.user_id) or
        exists(select 1 from public.dating_1on1_cards d where d.user_id=c.user_id))),
      'firstRequests',count(*) filter(where c.user_id is not null and exists(
        select 1 from public.dating_1on1_match_proposals m where m.source_user_id=c.user_id and m.source_selected_at is not null))
    ) from cohort c
$$;
revoke all on function public.admin_friend_style_summary(integer) from public,anon,authenticated;
grant execute on function public.admin_friend_style_summary(integer) to service_role;
commit;
