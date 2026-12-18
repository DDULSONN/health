-- Apply after toss_test_payment_orders.sql. Turn on new sales only after the
-- checkout and report permissions have been verified. No matching entitlements.
begin;
set local lock_timeout = '2s';

do $migration$
declare v_expr text;
begin
  select pg_get_expr(c.conbin,c.conrelid) into v_expr
    from pg_constraint c where c.conrelid='public.toss_test_payment_orders'::regclass
    and c.conname='toss_test_payment_orders_product_type_check' and c.contype='c';
  if v_expr is null then raise exception 'Toss product constraint missing'; end if;
  if strpos(v_expr,quote_literal('saju_report'))=0 then
    alter table public.toss_test_payment_orders drop constraint toss_test_payment_orders_product_type_check;
    execute format('alter table public.toss_test_payment_orders add constraint toss_test_payment_orders_product_type_check check ((%s) or product_type=%L) not valid',v_expr,'saju_report');
  end if;
end $migration$;

-- Older schemas allow members to insert orders. Keep that policy untouched
-- for other products, but never let a client forge a paid reading or change SKU.
alter table public.toss_test_payment_orders enable row level security;
drop policy if exists saju_order_insert_guard on public.toss_test_payment_orders;
create policy saju_order_insert_guard on public.toss_test_payment_orders as restrictive
  for insert to anon, authenticated with check (product_type <> 'saju_report');
drop policy if exists saju_order_update_guard on public.toss_test_payment_orders;
create policy saju_order_update_guard on public.toss_test_payment_orders as restrictive
  for update to anon, authenticated using (product_type <> 'saju_report') with check (product_type <> 'saju_report');
drop policy if exists saju_order_delete_guard on public.toss_test_payment_orders;
create policy saju_order_delete_guard on public.toss_test_payment_orders as restrictive
  for delete to anon, authenticated using (product_type <> 'saju_report');

-- Never put the report or the birth details in the payment history, metadata,
-- or provider request. Save the generated snapshot before the checkout starts.
create table if not exists public.saju_reports (
  order_id uuid primary key references public.toss_test_payment_orders(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
  report jsonb not null check (jsonb_typeof(report)='object' and report <> '{}'::jsonb),
  unique(user_id, fingerprint)
);
alter table public.saju_reports enable row level security;
revoke all on public.saju_reports from public, anon, authenticated, service_role;

-- The existing confirm handler writes the verified provider response, key,
-- approved_at and paid status together. This SKU needs no second grant: reads
-- always join the paid order. Reject mismatches in that very same transaction.
create or replace function public.guard_saju_payment() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('failed','canceled') then
    delete from public.saju_reports where order_id=new.id;
  elsif new.status='paid' and old.status <> 'paid' then
    if old.status <> 'ready' or new.amount <> 1000
      or new.approved_at is null or nullif(new.payment_key,'') is null
      or new.raw_response->>'status' is distinct from 'DONE'
      or new.raw_response->>'paymentKey' is distinct from new.payment_key
      or new.raw_response->>'orderId' is distinct from new.toss_order_id
      or new.raw_response->'totalAmount' is distinct from '1000'::jsonb
      or (new.raw_response->>'approvedAt')::timestamptz is distinct from new.approved_at
      or not exists(select 1 from public.saju_reports s where s.order_id=new.id and s.user_id=new.user_id)
    then raise exception 'SAJU_ORDER_INVALID'; end if;
  end if;
  return new;
end $$;
revoke all on function public.guard_saju_payment() from public, anon, authenticated;
drop trigger if exists guard_saju_payment on public.toss_test_payment_orders;
create trigger guard_saju_payment before update of status on public.toss_test_payment_orders
  for each row when (new.product_type='saju_report') execute function public.guard_saju_payment();

create or replace function public.reserve_saju_order(p_user_id uuid, p_fingerprint text, p_report jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_order public.toss_test_payment_orders;
begin
  if p_user_id is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_report) is distinct from 'object' or p_report='{}'::jsonb
    then raise exception 'SAJU_REPORT_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended('saju:'||p_user_id::text,0));
  select o.* into v_order from public.saju_reports s join public.toss_test_payment_orders o on o.id=s.order_id
    where s.user_id=p_user_id and s.fingerprint=p_fingerprint and o.user_id=s.user_id
      and o.product_type='saju_report' and o.amount=1000 and o.status in ('ready','paid')
    for update of o;
  if found then
    return jsonb_build_object('status',v_order.status,'orderId',v_order.toss_order_id,'reused',true);
  end if;
  if (select count(*) from public.toss_test_payment_orders where user_id=p_user_id
      and product_type='saju_report' and created_at >= now()-interval '1 hour') >= 10 then
    return jsonb_build_object('status','limited');
  end if;
  insert into public.toss_test_payment_orders(user_id,product_type,toss_order_id,order_name,amount,status)
    values(p_user_id,'saju_report',replace(gen_random_uuid()::text,'-',''),'짐툴 연애·결혼 사주',1000,'ready')
    returning * into v_order;
  insert into public.saju_reports(order_id,user_id,fingerprint,report) values(v_order.id,p_user_id,p_fingerprint,p_report);
  return jsonb_build_object('status','ready','orderId',v_order.toss_order_id,'reused',false);
end $$;

create or replace function public.read_saju_orders(p_user_id uuid, p_order_id text default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(
    jsonb_build_object('orderId',o.toss_order_id,'approvedAt',o.approved_at)
      || case when p_order_id is not null then jsonb_build_object('report',s.report) else '{}'::jsonb end
    order by o.approved_at desc
  ),'[]'::jsonb)
  from public.saju_reports s join public.toss_test_payment_orders o on o.id=s.order_id
  where o.user_id=p_user_id and s.user_id=p_user_id and o.product_type='saju_report'
    and o.status='paid' and o.amount=1000 and o.approved_at is not null
    and (p_order_id is null or o.toss_order_id=p_order_id);
$$;

revoke all on function public.reserve_saju_order(uuid,text,jsonb),public.read_saju_orders(uuid,text)
  from public, anon, authenticated;
grant execute on function public.reserve_saju_order(uuid,text,jsonb),public.read_saju_orders(uuid,text)
  to service_role;
commit;
notify pgrst, 'reload schema';
