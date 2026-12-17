begin;
set local lock_timeout = '3s';
set local statement_timeout = '15s';

-- One untrusted observation per order and stage. No payment keys or URLs.
create table if not exists public.contact_checkout_events (
  order_id uuid not null references public.toss_test_payment_orders(id) on delete cascade,
  stage text not null check (stage in ('redirect_requested', 'page_left', 'auth_return')),
  created_at timestamptz not null default now(),
  primary key (order_id, stage)
);
alter table public.contact_checkout_events enable row level security;
revoke all on public.contact_checkout_events from public, anon, authenticated, service_role;
grant select, insert on public.contact_checkout_events to service_role;
comment on table public.contact_checkout_events is
  'Browser observations only. Never used to determine payment, fulfillment or disclosure.';
commit;
notify pgrst, 'reload schema';
