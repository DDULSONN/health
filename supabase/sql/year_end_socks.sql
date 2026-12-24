-- 2026 연말 양말 이벤트. Requires dating_notifications.sql and the existing
-- open/paid/1:1 cards and 1:1 metric history. No changes to account/card flows.
-- Only the backend RPC is granted; the server resolves p_actor from the session
-- and checks requireAdminRoute's environment allowlist for all operator actions.
begin;
set local lock_timeout = '3s';

create table if not exists public.year_end_socks_campaign (
  singleton boolean primary key default true check (singleton),
  drawn_at timestamptz,
  exported_at timestamptz,
  purged_at timestamptz
);
insert into public.year_end_socks_campaign(singleton) values(true) on conflict do nothing;

create table if not exists public.year_end_socks_entries (
  user_id uuid primary key references auth.users(id) on delete cascade,
  entered_at timestamptz not null,
  note text check (char_length(note) <= 160),
  first_eligible boolean not null default false,
  track text check (track in ('thanks','welcome','first')),
  order_no text unique check (order_no ~ '^GT26-[0-9]{3}$'),
  -- Authenticated ciphertext supplied by the server. Never a plaintext address.
  shipment text check (length(shipment) between 40 and 4096 and shipment ~ '^[A-Za-z0-9+/]+={0,2}$'),
  consented_at timestamptz,
  was_exported boolean not null default false,
  tracking text unique check (tracking ~ '^[0-9]{10,14}$'),
  shipped_at timestamptz,
  check ((track is null) = (order_no is null)),
  check (consented_at is null or track is not null),
  check (shipment is null or consented_at is not null),
  check (shipped_at is null or consented_at is not null),
  check (tracking is null or shipped_at is not null)
);
-- A feedback note is not an entry. Only the draw can freeze participation.
alter table public.year_end_socks_entries add column if not exists in_draw boolean not null default false;
alter table public.year_end_socks_campaign enable row level security;
alter table public.year_end_socks_entries enable row level security;
revoke all on public.year_end_socks_campaign,public.year_end_socks_entries
  from public,anon,authenticated,service_role;

create or replace function public.year_end_socks(p_actor uuid,p_action text,p_input jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog
set lock_timeout = '4s' as $$
declare
  starts constant timestamptz := '2026-12-25 00:00+09';
  closes constant timestamptz := '2027-01-01 00:00+09';
  draw_start constant timestamptz := '2027-01-02 00:00+09';
  draw_end constant timestamptz := '2027-01-09 00:00+09'; -- Leave at least 24h to claim.
  claim_end constant timestamptz := '2027-01-10 00:00+09';
  erase_at constant timestamptz := '2027-02-01 00:00+09';
  success constant jsonb := '{"ok":true}';
  invalid constant jsonb := '{"ok":false,"code":"INVALID_INPUT"}';
  campaign public.year_end_socks_campaign%rowtype;
  member public.year_end_socks_entries%rowtype;
  ts timestamptz;
  phase text;
  existing boolean;
  editable boolean;
  thanks_pool uuid[];
  first_pool uuid[];
  welcome_pool uuid[];
  active_winners uuid[];
  can_draw boolean;
  can_export boolean;
  can_purge boolean;
  awaiting integer;
  ready integer;
  payload jsonb;
begin
  if p_action is null or p_action not in ('status','note','address','admin','draw','export','ship','purge','cleanup')
    or jsonb_typeof(p_input) is distinct from 'object' then return invalid; end if;

  -- Serialize writes, including address edits against the first workbook export.
  -- Sample the clock *after* waiting. No clock override from the client.
  if p_action in ('status','admin') then
    select * into strict campaign from public.year_end_socks_campaign for share;
  else
    select * into strict campaign from public.year_end_socks_campaign for update;
  end if;
  ts := clock_timestamp();
  if p_action='cleanup' then
    if p_actor is not null then return invalid; end if;
    if ts < erase_at then return success; end if;
  else
    select u.created_at < starts into existing
    from auth.users u join public.profiles p on p.user_id=u.id
    where u.id=p_actor and u.deleted_at is null and (u.banned_until is null or u.banned_until<=ts)
      and not coalesce(p.is_banned,false);
    if not found then return '{"ok":false,"code":"FORBIDDEN"}'; end if;
  end if;

  phase := case
    when campaign.purged_at is not null or ts>=erase_at then 'ended'
    when campaign.drawn_at is not null then 'drawn'
    when ts>=draw_end then 'ended'
    when ts>=closes then 'closed'
    when ts>=starts then 'open'
    else 'before' end;
  if p_action='note' and phase<>'open' then return '{"ok":false,"code":"NOT_OPEN"}'; end if;
  if p_action='draw' and campaign.drawn_at is not null then return success; end if;

  if p_action in ('status','note','admin','draw') then
    if campaign.drawn_at is not null then
      -- Later profile changes cannot create or remove a chance retroactively.
      select
        coalesce(array_agg(e.user_id) filter(where u.created_at<starts),'{}'),
        coalesce(array_agg(e.user_id) filter(where e.first_eligible),'{}'),
        coalesce(array_agg(e.user_id) filter(where u.created_at>=starts),'{}')
      into thanks_pool,first_pool,welcome_pool
      from public.year_end_socks_entries e join auth.users u on u.id=e.user_id
      where e.in_draw and (p_action='admin' or e.user_id=p_actor);
    else
      -- Shared live eligibility. No event page visit, optional note, or payment
      -- is required. Recheck valid cards and account state at the actual draw.
      with audience as (
        select u.id, u.created_at < starts as prior
        from auth.users u join public.profiles p on p.user_id=u.id
        where phase in ('open','closed') and u.confirmed_at is not null and not coalesce(u.is_anonymous,false)
          and ((p_action in ('admin','draw') and u.id<>p_actor) or (p_action in ('status','note') and u.id=p_actor))
          and p.role='user' and not coalesce(p.is_banned,false) and u.deleted_at is null
          and (u.banned_until is null or u.banned_until<=ts) and u.created_at<closes and u.created_at<=ts
      ), cards as materialized (
        select a.*, exists (
          select 1 from public.dating_1on1_cards c where c.user_id=a.id
            and c.status in ('submitted','reviewing','approved')
            and c.created_at>=starts and c.created_at<closes and c.created_at<=ts
        ) as has_profile
        from audience a
      )
      select
        coalesce(array_agg(id) filter(where prior),'{}'),
        coalesce(array_agg(id) filter(where prior and has_profile
          and not exists(select 1 from public.dating_1on1_cards h where h.user_id=cards.id and h.created_at<starts)
          -- Build the historical ID set once, not one metric scan per applicant.
          and cards.id not in (select m.user_id from public.dating_1on1_metric_events m
            where m.user_id is not null and m.event_kind='application_created' and m.occurred_at<starts)
        ),'{}'),
        coalesce(array_agg(id) filter(where not prior and (has_profile
          or exists(select 1 from public.dating_cards c where c.owner_user_id=cards.id
            and c.status in ('pending','public','expired') and c.created_at>=starts and c.created_at<closes and c.created_at<=ts)
          or exists(select 1 from public.dating_paid_cards c where c.user_id=cards.id
            and c.status in ('pending','approved','expired') and c.created_at>=starts and c.created_at<closes and c.created_at<=ts)
        )),'{}')
      into thanks_pool, first_pool, welcome_pool from cards;
    end if;

    can_draw := ts>=draw_start and phase='closed' and cardinality(thanks_pool)+cardinality(welcome_pool)>0;
    if p_action='note' then
      if cardinality(thanks_pool)+cardinality(welcome_pool)=0 then return '{"ok":false,"code":"NOT_ELIGIBLE"}'; end if;
      if jsonb_typeof(p_input->'note') is distinct from 'string' or length(p_input->>'note')>160
        or p_input->>'note' !~ '[^[:space:]]'
        then return invalid; end if;
      insert into public.year_end_socks_entries(user_id,entered_at,note)
      values(p_actor,ts,btrim(p_input->>'note'))
      on conflict(user_id) do nothing;
      return success;
    end if;
  end if;

  if p_action in ('status','address') then
    select * into member from public.year_end_socks_entries where user_id=p_actor;
    editable := phase='drawn' and ts<claim_end and campaign.exported_at is null and member.track is not null;
    if p_action='address' then
      if member.track is null then return '{"ok":false,"code":"NOT_WINNER"}'; end if;
      if not editable then return '{"ok":false,"code":"ADDRESS_CLOSED"}'; end if;
      if jsonb_typeof(p_input->'shipment') is distinct from 'string'
        or length(p_input->>'shipment') not between 40 and 4096
        or length(p_input->>'shipment') % 4 <> 0
        or p_input->>'shipment' !~ '^[A-Za-z0-9+/]+={0,2}$' then return invalid; end if;
      update public.year_end_socks_entries set shipment=p_input->>'shipment',consented_at=ts where user_id=p_actor;
      return success;
    end if;
    return jsonb_build_object('ok',true,'phase',phase,'existing',existing,
      'entered',cardinality(thanks_pool)+cardinality(welcome_pool)>0,
      'noteSent',member.note is not null and phase<>'ended',
      'eligible',array_remove(array[
        case when cardinality(thanks_pool)>0 then 'thanks' end,
        case when cardinality(first_pool)>0 then 'first' end,
        case when cardinality(welcome_pool)>0 then 'welcome' end
      ],null),
      'winner',case when member.track is not null then jsonb_build_object(
        'track',member.track,'orderNo',member.order_no,'submitted',member.consented_at is not null,
        'tracking',case when phase='drawn' then member.tracking end,'editable',editable,
        'shipment',case when editable then member.shipment end
      ) end);
  end if;

  if p_action='draw' then
    if not can_draw then return '{"ok":false,"code":"DRAW_UNAVAILABLE"}'; end if;
    -- Materialize once under the campaign lock, in the same transaction as
    -- selecting winners and notifying them. Preserve optional feedback.
    insert into public.year_end_socks_entries(user_id,entered_at,in_draw,first_eligible)
    select a.id,ts,true,f.id is not null
    from unnest(thanks_pool || welcome_pool) a(id)
    left join unnest(first_pool) f(id) on f.id=a.id
    on conflict(user_id) do update set in_draw=true,first_eligible=excluded.first_eligible;
    -- Draw the subset first; non-winning first-timers still have a thanks chance.
    -- Never move unused slots to another track or give two gifts to one person.
    with first_pick as materialized (
      select id from unnest(first_pool) id order by gen_random_uuid() limit 10
    ), thanks_pick as (
      select id from unnest(thanks_pool) id where id not in (select id from first_pick)
      order by gen_random_uuid() limit 20
    ), welcome_pick as (
      select id from unnest(welcome_pool) id order by gen_random_uuid() limit 50
    ), picks as (
      select id,'first' as track from first_pick union all
      select id,'thanks' from thanks_pick union all
      select id,'welcome' from welcome_pick
    ), numbered as (
      select id,track,'GT26-'||lpad(row_number() over(order by gen_random_uuid())::text,3,'0') as order_no from picks
    ), winners as (
      update public.year_end_socks_entries e set track=n.track,order_no=n.order_no
      from numbered n where e.user_id=n.id returning e.user_id
    )
    insert into public.notifications(user_id,type,meta_json)
    select user_id,'comment',jsonb_build_object(
      'notification_type','year_end_socks_winner','notification_title','연말 양말 이벤트에 당첨됐어요!',
      'notification_body','1월 9일까지 이벤트 페이지에서 배송지를 입력해 주세요.',
      'notification_route','/events/socks') from winners;
    if not found then raise exception 'DRAW_UNAVAILABLE'; end if;
    update public.year_end_socks_campaign set drawn_at=ts;
    return success;
  end if;

  -- A post-draw withdrawal must not expose a recipient's address, block the
  -- remaining orders or leave an operator trying to ship an unexported order.
  select coalesce(array_agg(e.user_id),'{}'),count(*) filter(where e.consented_at is null),
    count(*) filter(where e.shipment is not null and e.shipped_at is null)
    into active_winners,awaiting,ready from public.year_end_socks_entries e
    join auth.users u on u.id=e.user_id join public.profiles p on p.user_id=e.user_id
    where e.track is not null and u.deleted_at is null and (u.banned_until is null or u.banned_until<=ts)
      and not coalesce(p.is_banned,false);
  can_export := phase='drawn' and (awaiting=0 or ts>=claim_end) and ready>0;
  can_purge := campaign.purged_at is null and
    (ts>=erase_at or (phase='drawn' and (awaiting=0 or ts>=claim_end) and ready=0));

  if p_action='admin' then
    return jsonb_build_object('ok',true,'phase',phase,'entries',cardinality(thanks_pool)+cardinality(welcome_pool),
      'counts',jsonb_build_object('thanks',cardinality(thanks_pool),'first',cardinality(first_pool),
        'welcome',cardinality(welcome_pool)),
      'canDraw',can_draw,'canExport',can_export,'canPurge',can_purge,
      'drawnAt',campaign.drawn_at,'exportedAt',campaign.exported_at,'purgedAt',campaign.purged_at,
      'notes',array(select note from public.year_end_socks_entries where note is not null and phase<>'ended'
        and user_id=any(thanks_pool || welcome_pool)
        order by entered_at desc limit 50),
      'winners',coalesce((select jsonb_agg(jsonb_build_object(
        'orderNo',order_no,'track',track,'submitted',consented_at is not null,
        'tracking',case when phase='drawn' then tracking end
      ) order by order_no) from public.year_end_socks_entries where user_id=any(active_winners)),'[]'));
  end if;

  if p_action='export' then
    if not can_export then return '{"ok":false,"code":"EXPORT_UNAVAILABLE"}'; end if;
    with orders as (
      update public.year_end_socks_entries set was_exported=true
        where user_id=any(active_winners) and shipment is not null and shipped_at is null
        returning order_no,user_id,shipment
    )
    select jsonb_agg(jsonb_build_object('orderNo',order_no,'userId',user_id,'shipment',shipment) order by order_no)
      into payload from orders;
    if payload is null then return '{"ok":false,"code":"EXPORT_UNAVAILABLE"}'; end if;
    update public.year_end_socks_campaign set exported_at=coalesce(exported_at,ts);
    return jsonb_build_object('ok',true,'rows',payload);
  end if;

  if p_action='ship' then
    if phase<>'drawn' or campaign.exported_at is null then return '{"ok":false,"code":"SHIP_UNAVAILABLE"}'; end if;
    payload := p_input->'items';
    if jsonb_typeof(payload) is distinct from 'array' then return invalid; end if;
    if jsonb_array_length(payload) not between 1 and 80 or exists (
      select 1 from jsonb_array_elements(payload) item
      where jsonb_typeof(item->'orderNo') is distinct from 'string' or item->>'orderNo' !~ '^GT26-[0-9]{3}$'
        or jsonb_typeof(item->'tracking') is distinct from 'string' or item->>'tracking' !~ '^[0-9]{10,14}$'
    ) then return invalid; end if;
    -- Validate the entire batch before changing a row. Exact retries are harmless.
    if exists (
      select 1 from jsonb_to_recordset(payload) i("orderNo" text,tracking text)
      left join public.year_end_socks_entries e on e.order_no=i."orderNo"
      left join public.year_end_socks_entries other on other.tracking=i.tracking
      having count(distinct i."orderNo")<>count(*) or count(distinct i.tracking)<>count(*) or
        bool_or(e.shipment is null or not e.was_exported or e.user_id<>all(active_winners)
          or (e.tracking is not null and e.tracking<>i.tracking)
          or (other.order_no is not null and other.order_no<>i."orderNo"))
    ) then return invalid; end if;
    with shipped as (
      update public.year_end_socks_entries e set tracking=i.tracking,shipped_at=ts
      from jsonb_to_recordset(payload) i("orderNo" text,tracking text)
      where e.order_no=i."orderNo" and e.shipped_at is null returning e.user_id
    )
    insert into public.notifications(user_id,type,meta_json)
    select user_id,'comment',jsonb_build_object(
      'notification_type','year_end_socks_shipped','notification_title','연말 선물 양말을 발송했어요',
      'notification_body','이벤트 페이지에서 운송장 번호를 확인해 주세요.',
      'notification_route','/events/socks') from shipped;
    return success;
  end if;

  -- Manual purge once all submitted orders shipped; scheduled hard stop
  -- Feb 1 KST regardless of submission, export or shipment state.
  if campaign.purged_at is not null then return success; end if;
  if not can_purge then return '{"ok":false,"code":"PURGE_UNAVAILABLE"}'; end if;
  update public.year_end_socks_entries set shipment=null,tracking=null,note=null
    where shipment is not null or tracking is not null or note is not null;
  update public.year_end_socks_campaign set purged_at=ts;
  return success;
end;
$$;

revoke all on function public.year_end_socks(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.year_end_socks(uuid,text,jsonb) to service_role;
commit;
notify pgrst,'reload schema';
