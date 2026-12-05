-- Opt-in Instagram introductions. Service-only; does not modify dating cards,
-- matches, purchase orders, or credits. Publishing/removal itself is manual.
begin;
set local lock_timeout = '3s';

create table if not exists public.dating_instagram_spotlight_applications (
  id uuid primary key default gen_random_uuid(),
  applicant_user_id uuid references auth.users(id) on delete set null,
  card_id uuid references public.dating_cards(id) on delete set null,
  card_fingerprint text check (card_fingerprint is null or card_fingerprint ~ '^[0-9a-f]{64}$'),
  status text not null default 'pending' check (status in
    ('pending','selected','declined','published','withdrawn','removal_requested','removed')),
  note text not null default '' check (char_length(note) <= 300),
  consent_version text not null,
  consented_at timestamptz not null default now(),
  post_url text check (post_url is null or post_url ~ '^https://www[.]instagram[.]com/(p|reel)/[A-Za-z0-9_-]{5,32}/$'),
  reviewed_by_user_id uuid references auth.users(id) on delete set null,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status not in ('published','removal_requested') or (post_url is not null and published_at is not null))
);

-- A URL recorded after consent was lost is tracked for external removal only.
-- It must not conflict with a new application the member has already made.
alter table public.dating_instagram_spotlight_applications
  add column if not exists manual_removal_only boolean not null default false;

create unique index if not exists idx_dating_instagram_spotlight_one_active_consent
  on public.dating_instagram_spotlight_applications (applicant_user_id)
  where status in ('pending','selected','published') or (status = 'removal_requested' and not manual_removal_only);
drop index if exists public.idx_dating_instagram_spotlight_one_active;
create index if not exists idx_dating_instagram_spotlight_member
  on public.dating_instagram_spotlight_applications (applicant_user_id, created_at desc, id desc);
create index if not exists idx_dating_instagram_spotlight_list
  on public.dating_instagram_spotlight_applications (status, created_at desc, id desc);
create index if not exists idx_dating_instagram_spotlight_all
  on public.dating_instagram_spotlight_applications (created_at desc, id desc);
create index if not exists idx_dating_instagram_spotlight_active_feed
  on public.dating_instagram_spotlight_applications (published_at desc, card_id) where status = 'published';
create unique index if not exists idx_dating_instagram_spotlight_post
  on public.dating_instagram_spotlight_applications (post_url) where post_url is not null;

alter table public.dating_instagram_spotlight_applications enable row level security;
revoke all on public.dating_instagram_spotlight_applications from public, anon, authenticated;
grant select, insert, update, delete on public.dating_instagram_spotlight_applications to service_role;

-- Holds an approval fingerprint, not a copy of any contact data, text, or photo.
-- Owner-only photo modes and member-only cards never qualify for external reuse.
create or replace function public.dating_instagram_spotlight_card_view(p_card_id uuid, p_owner_user_id uuid)
returns jsonb language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'id', c.id, 'nickname', c.display_nickname, 'age', c.age, 'region', c.region,
    'photo_path', c.photo_paths ->> 0,
    'fingerprint', encode(sha256(convert_to(jsonb_build_array(
      c.id, c.owner_user_id, c.sex, c.display_nickname, c.age, c.region, c.height_cm,
      c.job, c.training_years, c.ideal_type, to_jsonb(c) -> 'strengths_text',
      c.instagram_id, c.photo_paths, to_jsonb(c) -> 'photo_visibility', c.published_at
    )::text, 'UTF8')), 'hex')
  )
  from public.dating_cards c join public.profiles p on p.user_id = c.owner_user_id
  where c.id = p_card_id and c.owner_user_id = p_owner_user_id
    and c.status = 'public' and c.published_at is not null and c.expires_at > now()
    and c.age between 19 and 99
    and length(btrim(c.display_nickname)) > 0
    and coalesce(to_jsonb(c) ->> 'photo_visibility', 'blur') = 'public'
    and coalesce(to_jsonb(c) ->> 'members_only', 'false') = 'false'
    and p.phone_verified is true and p.is_banned is not true
    and c.photo_paths ->> 0 ~ ('^cards/' || p_owner_user_id::text || '/raw/[A-Za-z0-9_-]+[.][A-Za-z0-9]+$')
$$;

create or replace function public.get_dating_instagram_spotlight_member(p_user_id uuid)
returns jsonb language sql stable set search_path = ''
as $$
  with recent as (
    select a.* from public.dating_instagram_spotlight_applications a where a.applicant_user_id = p_user_id
      and (a.created_at > now() - interval '90 days' or a.status in ('published','removal_requested'))
    order by a.created_at desc, a.id desc limit 1
  ), eligible as (
    select public.dating_instagram_spotlight_card_view(c.id, p_user_id) as card
    from public.dating_cards c
    where c.owner_user_id = p_user_id and c.status = 'public' and c.expires_at > now()
    order by c.published_at desc nulls last, c.created_at desc, c.id desc
  )
  select jsonb_build_object(
    'application', (select to_jsonb(a) || jsonb_build_object('status',
      case when a.status = 'published' and a.card_id is null then 'removal_requested' else a.status end)
      from recent a),
    'card', (select e.card from eligible e where e.card is not null limit 1)
  )
$$;

create or replace function public.submit_dating_instagram_spotlight(
  p_user_id uuid, p_card_id uuid, p_card_revision text, p_note text, p_review_consent boolean,
  p_publish_consent boolean, p_ownership_confirmed boolean, p_consent_version text
)
returns jsonb language plpgsql set search_path = ''
as $$
declare v_card jsonb; v_application public.dating_instagram_spotlight_applications%rowtype;
begin
  if p_user_id is null or p_card_id is null or p_card_revision is null or p_card_revision !~ '^[0-9a-f]{64}$'
    or p_review_consent is distinct from true
    or p_publish_consent is distinct from true or p_ownership_confirmed is distinct from true
    or p_consent_version is distinct from '2026-12-05-v1' or char_length(coalesce(p_note, '')) > 300 then
    return jsonb_build_object('code', 'INVALID_CONSENT');
  end if;
  -- Serialize duplicate requests across tabs; the partial unique index is the backstop.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 26391));
  perform 1 from public.dating_cards c where c.id = p_card_id and c.owner_user_id = p_user_id for share;
  if not found then return jsonb_build_object('code', 'CARD_UNAVAILABLE'); end if;
  perform 1 from public.profiles p where p.user_id = p_user_id for share;
  v_card := public.dating_instagram_spotlight_card_view(p_card_id, p_user_id);
  if v_card is null then return jsonb_build_object('code', 'CARD_UNAVAILABLE'); end if;
  if p_card_revision is distinct from v_card ->> 'fingerprint' then
    return jsonb_build_object('code', 'CARD_CHANGED');
  end if;
  select a.* into v_application from public.dating_instagram_spotlight_applications a
  where a.applicant_user_id = p_user_id and
    (a.status in ('pending','selected','published') or (a.status = 'removal_requested' and not a.manual_removal_only))
  for update;
  if found then
    if v_application.status = 'pending' and v_application.card_id = p_card_id
      and v_application.card_fingerprint = v_card ->> 'fingerprint'
      and v_application.note = btrim(coalesce(p_note, ''))
      and v_application.consent_version = p_consent_version then
      return jsonb_build_object('application', to_jsonb(v_application));
    end if;
    return jsonb_build_object('code', 'APPLICATION_EXISTS');
  end if;
  -- Permit a real photo-change retry without permitting unlimited
  -- submit/withdraw churn. Idempotent pending retries above cost no slot.
  if (select count(*) from (
    select 1 from public.dating_instagram_spotlight_applications a
    where a.applicant_user_id = p_user_id and a.created_at > now() - interval '24 hours'
    limit 3
  ) recent) >= 3 then
    return jsonb_build_object('code', 'SUBMISSION_LIMIT');
  end if;
  insert into public.dating_instagram_spotlight_applications
    (applicant_user_id, card_id, card_fingerprint, note, consent_version)
  values (p_user_id, p_card_id, v_card ->> 'fingerprint', btrim(coalesce(p_note, '')), p_consent_version)
  returning * into v_application;
  return jsonb_build_object('application', to_jsonb(v_application));
end
$$;

create or replace function public.withdraw_dating_instagram_spotlight(p_user_id uuid, p_id uuid)
returns jsonb language plpgsql set search_path = ''
as $$
declare v_application public.dating_instagram_spotlight_applications%rowtype;
begin
  select a.* into v_application from public.dating_instagram_spotlight_applications a
  where a.id = p_id and a.applicant_user_id = p_user_id for update;
  if not found then return jsonb_build_object('code', 'NOT_FOUND'); end if;
  if v_application.status in ('withdrawn','removal_requested') then
    return jsonb_build_object('application', to_jsonb(v_application));
  end if;
  if v_application.status not in ('pending','selected','published') then
    return jsonb_build_object('code', 'STATUS_CHANGED');
  end if;
  update public.dating_instagram_spotlight_applications a
  set status = case when v_application.status = 'published' then 'removal_requested' else 'withdrawn' end,
    note = '', card_fingerprint = null, updated_at = now()
  where a.id = v_application.id returning a.* into v_application;
  return jsonb_build_object('application', to_jsonb(v_application));
end
$$;

create or replace function public.review_dating_instagram_spotlight(
  p_actor_user_id uuid, p_id uuid, p_action text, p_post_url text
)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  v_application public.dating_instagram_spotlight_applications%rowtype;
  v_card_id uuid; v_user_id uuid; v_card jsonb; v_status text; v_constraint text;
  v_card_changed boolean := false; v_removal_only boolean := false;
begin
  if p_actor_user_id is null or p_action is null or p_action not in ('select','decline','publish','remove')
    or (p_action = 'publish' and (p_post_url is null
      or p_post_url !~ '^https://www[.]instagram[.]com/(p|reel)/[A-Za-z0-9_-]{5,32}/$')) then
    return jsonb_build_object('code', 'INVALID_ACTION');
  end if;
  -- Lock the live generation before the application to match FK cleanup order.
  if p_action in ('select','publish') then
    select a.card_id, a.applicant_user_id into v_card_id, v_user_id
    from public.dating_instagram_spotlight_applications a where a.id = p_id;
    perform 1 from public.dating_cards c where c.id = v_card_id and c.owner_user_id = v_user_id for share;
    perform 1 from public.profiles p where p.user_id = v_user_id for share;
  end if;
  select a.* into v_application from public.dating_instagram_spotlight_applications a where a.id = p_id for update;
  if not found then return jsonb_build_object('code', 'NOT_FOUND'); end if;
  v_status := case p_action when 'select' then 'selected' when 'decline' then 'declined'
    when 'publish' then 'published' when 'remove' then 'removed' end;
  if v_application.status = v_status and (p_action <> 'publish' or v_application.post_url = p_post_url) then
    return jsonb_build_object('application', to_jsonb(v_application));
  end if;
  if p_action = 'publish' and v_application.status = 'removal_requested' and v_application.post_url = p_post_url then
    return jsonb_build_object('application', to_jsonb(v_application));
  end if;
  if not ((p_action = 'select' and v_application.status = 'pending')
    or (p_action = 'decline' and v_application.status in ('pending','selected'))
    or (p_action = 'publish' and (v_application.status = 'selected'
      or (v_application.status = 'withdrawn' and v_application.reviewed_by_user_id is not null)))
    or (p_action = 'remove' and v_application.status in ('published','removal_requested'))) then
    return jsonb_build_object('code', 'STATUS_CHANGED');
  end if;
  if p_action in ('select','publish') then
    if v_application.created_at <= now() - interval '90 days'
      or v_application.card_id is distinct from v_card_id or v_application.applicant_user_id is distinct from v_user_id
      or v_application.consent_version is distinct from '2026-12-05-v1' then
      v_card_changed := true;
    else
      v_card := public.dating_instagram_spotlight_card_view(v_card_id, v_user_id);
      v_card_changed := v_card is null or v_application.card_fingerprint is distinct from v_card ->> 'fingerprint';
    end if;
    if p_action = 'select' and v_card_changed then
      return jsonb_build_object('code', 'CARD_CHANGED');
    end if;
    if p_action = 'publish' and (v_card_changed or v_application.status = 'withdrawn') then
      -- The external post exists before we receive its URL. Record only its
      -- removal, even if consent was revoked during the manual publish.
      v_status := 'removal_requested';
      v_removal_only := true;
    end if;
  end if;
  update public.dating_instagram_spotlight_applications a set status = v_status,
    post_url = case when p_action = 'publish' then p_post_url when p_action = 'remove' then null else a.post_url end,
    published_at = case when p_action = 'publish' then now() else a.published_at end,
    note = case when p_action in ('decline','publish','remove') then '' else a.note end,
    card_fingerprint = case when p_action in ('decline','remove') or v_removal_only then null else a.card_fingerprint end,
    manual_removal_only = a.manual_removal_only or v_removal_only,
    reviewed_by_user_id = p_actor_user_id, updated_at = now()
  where a.id = v_application.id returning a.* into v_application;
  return jsonb_build_object('application', to_jsonb(v_application));
exception when unique_violation then
  get stacked diagnostics v_constraint = constraint_name;
  if v_constraint = 'idx_dating_instagram_spotlight_post' then
    return jsonb_build_object('code', 'POST_URL_USED');
  end if;
  raise;
end
$$;

create or replace function public.list_dating_instagram_spotlight(
  p_status text default null, p_before timestamptz default null, p_before_id uuid default null
)
returns jsonb language sql stable set search_path = ''
as $$
  with items as (
    select a.*, case when a.status = 'published' and (a.applicant_user_id is null or a.card_id is null)
      then 'removal_requested' else a.status end as effective_status
    from public.dating_instagram_spotlight_applications a
    where (p_status is null or p_status = case
        when a.status = 'published' and (a.applicant_user_id is null or a.card_id is null) then 'removal_requested'
        else a.status end)
      and (p_before is null or (a.created_at, a.id) < (p_before, p_before_id))
      and (a.created_at > now() - interval '90 days' or a.status in ('published','removal_requested'))
    order by a.created_at desc, a.id desc limit 21
  )
  select coalesce(jsonb_agg((to_jsonb(a) - 'effective_status') || jsonb_build_object('status', a.effective_status, 'card',
    case when a.status in ('pending','selected') and a.created_at > now() - interval '90 days'
      and a.card_fingerprint = current_card.card ->> 'fingerprint' then current_card.card else null end)
    order by a.created_at desc, a.id desc), '[]'::jsonb)
  from items a left join lateral (
    select public.dating_instagram_spotlight_card_view(a.card_id, a.applicant_user_id) as card
    where a.status in ('pending','selected')
  ) current_card on true
$$;

create or replace function public.get_active_dating_instagram_spotlight_cards()
returns table(card_id uuid, published_at timestamptz) language sql stable set search_path = ''
as $$
  select a.card_id, a.published_at from public.dating_instagram_spotlight_applications a
  where a.status = 'published' and a.published_at > now() - interval '48 hours' and a.published_at <= now()
    and a.card_fingerprint = public.dating_instagram_spotlight_card_view(a.card_id, a.applicant_user_id) ->> 'fingerprint'
  order by a.published_at desc, a.card_id
$$;

-- The consent snapshot and card contents are evaluated within one statement.
-- Only the same card row is returned; this never publishes, renews or clones it.
create or replace function public.get_dating_instagram_spotlight_feed(p_target_sex text)
returns table(card_id uuid, published_at timestamptz, card jsonb)
language sql stable set search_path = ''
as $$
  select a.card_id, a.published_at, jsonb_build_object(
    'id', c.id, 'owner_user_id', c.owner_user_id, 'sex', c.sex, 'display_nickname', c.display_nickname,
    'age', c.age, 'region', c.region, 'height_cm', c.height_cm, 'job', c.job, 'training_years', c.training_years,
    'ideal_type', c.ideal_type, 'strengths_text', to_jsonb(c) -> 'strengths_text',
    'photo_visibility', to_jsonb(c) -> 'photo_visibility', 'photo_paths', c.photo_paths,
    'blur_paths', to_jsonb(c) -> 'blur_paths', 'blur_thumb_path', to_jsonb(c) -> 'blur_thumb_path',
    'total_3lift', to_jsonb(c) -> 'total_3lift', 'percent_all', to_jsonb(c) -> 'percent_all',
    'is_3lift_verified', to_jsonb(c) -> 'is_3lift_verified',
    -- Internal only: needed for the same contact-block checks as ordinary cards.
    'instagram_id', c.instagram_id, 'expires_at', c.expires_at, 'created_at', c.created_at,
    'published_at', c.published_at, 'members_only', to_jsonb(c) -> 'members_only', 'status', c.status
  )
  from public.get_active_dating_instagram_spotlight_cards() a
  join public.dating_cards c on c.id = a.card_id
  where p_target_sex in ('male','female') and c.sex = p_target_sex
  order by a.published_at desc, a.card_id
  limit 30
$$;

-- Scheduled by the application, never advances an external removal.
create or replace function public.purge_dating_instagram_spotlight()
returns integer language plpgsql set search_path = ''
as $$
declare v_deleted integer;
begin
  delete from public.dating_instagram_spotlight_applications a
  where (a.created_at <= now() - interval '90 days' or a.applicant_user_id is null)
    and a.status in ('pending','selected','declined','withdrawn','removed');
  get diagnostics v_deleted = row_count;
  update public.dating_instagram_spotlight_applications a
  set status = 'removal_requested', note = '', card_fingerprint = null, updated_at = now()
  where a.status = 'published' and (a.applicant_user_id is null or a.card_id is null);
  update public.dating_instagram_spotlight_applications a
  set note = '', card_fingerprint = null
  where (a.created_at <= now() - interval '90 days' or a.applicant_user_id is null)
    and a.status in ('published','removal_requested') and (a.note <> '' or a.card_fingerprint is not null);
  return v_deleted;
end
$$;

revoke all on function public.dating_instagram_spotlight_card_view(uuid, uuid),
  public.get_dating_instagram_spotlight_member(uuid),
  public.submit_dating_instagram_spotlight(uuid, uuid, text, text, boolean, boolean, boolean, text),
  public.withdraw_dating_instagram_spotlight(uuid, uuid),
  public.review_dating_instagram_spotlight(uuid, uuid, text, text),
  public.list_dating_instagram_spotlight(text, timestamptz, uuid),
  public.get_active_dating_instagram_spotlight_cards(), public.get_dating_instagram_spotlight_feed(text),
  public.purge_dating_instagram_spotlight()
  from public, anon, authenticated;
grant execute on function public.dating_instagram_spotlight_card_view(uuid, uuid),
  public.get_dating_instagram_spotlight_member(uuid),
  public.submit_dating_instagram_spotlight(uuid, uuid, text, text, boolean, boolean, boolean, text),
  public.withdraw_dating_instagram_spotlight(uuid, uuid),
  public.review_dating_instagram_spotlight(uuid, uuid, text, text),
  public.list_dating_instagram_spotlight(text, timestamptz, uuid),
  public.get_active_dating_instagram_spotlight_cards(), public.get_dating_instagram_spotlight_feed(text),
  public.purge_dating_instagram_spotlight()
  to service_role;
commit;

notify pgrst, 'reload schema';
