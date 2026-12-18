-- Apply after saju_reports.sql. Keep the optional interpretation on the
-- snapshot so cancellation and account deletion remove both together.
begin;
set local lock_timeout = '2s';

alter table public.saju_reports
  add column if not exists ai_reading jsonb,
  add column if not exists ai_token uuid,
  add column if not exists ai_claimed_at timestamptz,
  add column if not exists ai_attempts smallint not null default 0 check (ai_attempts between 0 and 2);
alter table public.saju_reports enable row level security;
revoke all on public.saju_reports from public, anon, authenticated, service_role;

-- A failed or abandoned first request allows one more explicit request.
-- Viewing a report never reserves a slot or invokes a provider.
create or replace function public.saju_ai_state(s public.saju_reports)
returns jsonb language sql stable set search_path = '' as $$
  select case
    when s.ai_reading is not null then jsonb_build_object('status','ready','reading',s.ai_reading)
    when s.ai_token is not null and s.ai_claimed_at > statement_timestamp() - interval '90 seconds'
      then jsonb_build_object('status','processing')
    when s.ai_attempts >= 2 then jsonb_build_object('status','unavailable')
    when s.ai_attempts = 1 then jsonb_build_object('status','failed')
    else jsonb_build_object('status','available')
  end;
$$;

-- Lock in the same order as guard_saju_payment: order, then snapshot.
-- Each RPC is its own transaction. No lock is held during generation.
create or replace function public.lock_saju_ai_report(p_user_id uuid,p_order_id text)
returns public.saju_reports language plpgsql set search_path = '' as $$
declare
  v_id uuid;
  v_report public.saju_reports;
begin
  select o.id into v_id from public.toss_test_payment_orders o
    where o.toss_order_id=p_order_id and o.user_id=p_user_id and o.product_type='saju_report'
      and o.status='paid' and o.amount=1000 and o.approved_at is not null
    for update;
  if not found then return null; end if;
  select s.* into v_report from public.saju_reports s
    where s.order_id=v_id and s.user_id=p_user_id for update;
  return v_report;
end $$;

revoke all on function public.saju_ai_state(public.saju_reports),public.lock_saju_ai_report(uuid,text)
  from public, anon, authenticated, service_role;

create or replace function public.read_saju_orders(p_user_id uuid, p_order_id text default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(
    jsonb_build_object('orderId',o.toss_order_id,'approvedAt',o.approved_at)
      || case when p_order_id is not null
        then jsonb_build_object('report',s.report,'ai',public.saju_ai_state(s)) else '{}'::jsonb end
    order by o.approved_at desc
  ),'[]'::jsonb)
  from public.saju_reports s join public.toss_test_payment_orders o on o.id=s.order_id
  where o.user_id=p_user_id and s.user_id=p_user_id and o.product_type='saju_report'
    and o.status='paid' and o.amount=1000 and o.approved_at is not null
    and (p_order_id is null or o.toss_order_id=p_order_id);
$$;

create or replace function public.claim_saju_ai(p_user_id uuid,p_order_id text,p_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_report public.saju_reports;
  v_state jsonb;
begin
  v_report := public.lock_saju_ai_report(p_user_id,p_order_id);
  if v_report.order_id is null or p_token is null then return jsonb_build_object('status','missing'); end if;
  v_state := public.saju_ai_state(v_report);
  if v_state->>'status' not in ('available','failed') then return v_state; end if;
  if v_report.ai_token=p_token then return jsonb_build_object('status','unavailable'); end if;
  update public.saju_reports set ai_token=p_token,ai_claimed_at=clock_timestamp(),ai_attempts=ai_attempts+1
    where order_id=v_report.order_id;
  return jsonb_build_object('status','claimed','report',v_report.report);
end $$;

create or replace function public.finish_saju_ai(p_user_id uuid,p_order_id text,p_token uuid,p_reading jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_report public.saju_reports;
  v_state jsonb;
  v_keys constant text[] := array['love','partner','marriage','timing','caution'];
begin
  v_report := public.lock_saju_ai_report(p_user_id,p_order_id);
  if v_report.order_id is null then return jsonb_build_object('status','missing'); end if;
  v_state := public.saju_ai_state(v_report);
  if v_state->>'status' <> 'processing' or p_token is distinct from v_report.ai_token then
    -- Never let a late worker overwrite a retry or return an uncommitted result.
    if v_state->>'status' in ('available','ready') then return jsonb_build_object('status','unavailable'); end if;
    return v_state;
  end if;

  -- SQL null denotes provider failure. Treat malformed responses the same way.
  if jsonb_typeof(p_reading) is distinct from 'object' then
    p_reading := null;
  elsif not (p_reading ?& v_keys) or p_reading - v_keys <> '{}'::jsonb
    or exists (select 1 from jsonb_each(p_reading) where jsonb_typeof(value) <> 'string'
      or length(value #>> '{}') > 1000 or (value #>> '{}') !~ '[^[:space:]]') then
    p_reading := null;
  end if;
  update public.saju_reports set ai_reading=p_reading, ai_token=null, ai_claimed_at=null
    where order_id=v_report.order_id returning * into v_report;
  return public.saju_ai_state(v_report);
end $$;

revoke all on function public.read_saju_orders(uuid,text),public.claim_saju_ai(uuid,text,uuid),
  public.finish_saju_ai(uuid,text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.read_saju_orders(uuid,text),public.claim_saju_ai(uuid,text,uuid),
  public.finish_saju_ai(uuid,text,uuid,jsonb) to service_role;
commit;
notify pgrst, 'reload schema';
