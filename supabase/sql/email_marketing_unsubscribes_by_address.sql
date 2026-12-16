begin;
set local lock_timeout = '3s';

alter table public.email_marketing_unsubscribes
  alter column user_id drop not null,
  drop constraint if exists email_marketing_unsubscribes_user_id_fkey,
  add constraint email_marketing_unsubscribes_user_id_fkey
    foreign key (user_id) references auth.users(id) on delete set null;

alter table public.email_marketing_unsubscribes enable row level security;
revoke all on table public.email_marketing_unsubscribes from public, anon, authenticated;
grant select, insert, update, delete on table public.email_marketing_unsubscribes to service_role;

create index if not exists idx_email_marketing_unsubscribes_address_campaign
  on public.email_marketing_unsubscribes (lower(btrim(email)), campaign_key);

create or replace function public.record_email_marketing_unsubscribe(
  p_user_id uuid,
  p_email text,
  p_campaign_key text,
  p_source text,
  p_reason text default null,
  p_user_agent text default null,
  p_ip_address text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_email text := nullif(lower(btrim(p_email)), '');
  matching_user_id uuid;
  unsubscribe_id uuid;
begin
  if p_campaign_key is null or p_campaign_key not in (
    'all', 'dating_notifications', 'dating_registration_reminder',
    'one_on_one_outreach', 'open_card_outreach'
  ) then
    raise exception 'Invalid email unsubscribe campaign' using errcode = '22023';
  end if;

  -- Lock the matching auth row against deletion and address changes until the write finishes.
  select auth_user.id
    into matching_user_id
    from auth.users as auth_user
    where auth_user.id = p_user_id
      and nullif(lower(btrim(auth_user.email)), '') is not distinct from normalized_email
    for share;

  if normalized_email is not null then
    perform pg_advisory_xact_lock(hashtextextended(normalized_email || ':' || p_campaign_key, 871005));
  elsif matching_user_id is null then
    raise exception 'Email unsubscribe address is required' using errcode = '22023';
  end if;

  if matching_user_id is not null then
    insert into public.email_marketing_unsubscribes as existing (
      user_id, email, campaign_key, source, reason, user_agent, ip_address
    ) values (
      matching_user_id, normalized_email, p_campaign_key, p_source, p_reason, p_user_agent, p_ip_address
    )
    on conflict (user_id, campaign_key) do update
      set email = excluded.email,
          source = excluded.source,
          reason = excluded.reason,
          user_agent = excluded.user_agent,
          ip_address = excluded.ip_address,
          unsubscribed_at = now()
      where nullif(lower(btrim(existing.email)), '') is null and excluded.email is not null
    returning id into unsubscribe_id;

    if unsubscribe_id is null then
      select id into unsubscribe_id
        from public.email_marketing_unsubscribes
        where user_id = matching_user_id
          and campaign_key = p_campaign_key
          and (normalized_email is null or lower(btrim(email)) = normalized_email);
    end if;

    if unsubscribe_id is not null then
      return unsubscribe_id;
    end if;
    -- The account already opted out with another address. Its existing row stays intact.
  end if;

  select id into unsubscribe_id
    from public.email_marketing_unsubscribes
    where user_id is null
      and lower(btrim(email)) = normalized_email
      and campaign_key = p_campaign_key
    order by unsubscribed_at desc, id
    limit 1;

  if unsubscribe_id is null then
    insert into public.email_marketing_unsubscribes (
      user_id, email, campaign_key, source, reason, user_agent, ip_address
    ) values (
      null, normalized_email, p_campaign_key, p_source, p_reason, p_user_agent, p_ip_address
    )
    returning id into unsubscribe_id;
  end if;

  return unsubscribe_id;
end;
$$;

create or replace function public.is_email_marketing_address_unsubscribed(
  p_email text,
  p_campaign_key text
) returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_campaign_key is null or p_campaign_key not in (
    'all', 'dating_notifications', 'dating_registration_reminder',
    'one_on_one_outreach', 'open_card_outreach'
  ) then
    raise exception 'Invalid email unsubscribe campaign' using errcode = '22023';
  end if;

  return exists (
    select 1
      from public.email_marketing_unsubscribes
      where lower(btrim(email)) = nullif(lower(btrim(p_email)), '')
        and campaign_key in (p_campaign_key, 'all')
  );
end;
$$;

create or replace function public.get_email_marketing_unsubscribe_status(
  p_user_id uuid
) returns table(unsubscribed_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select entry.unsubscribed_at
    from public.email_marketing_unsubscribes as entry
    where entry.campaign_key in (
      'all', 'dating_notifications', 'dating_registration_reminder',
      'one_on_one_outreach', 'open_card_outreach'
    )
    and (
      entry.user_id = p_user_id
      or lower(btrim(entry.email)) = (
        select nullif(lower(btrim(auth_user.email)), '')
          from auth.users as auth_user
          where auth_user.id = p_user_id
            and auth_user.email_confirmed_at is not null
      )
    )
    order by entry.unsubscribed_at desc
    limit 1;
$$;

create or replace function public.clear_email_marketing_unsubscribes(
  p_user_id uuid
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  known_campaigns constant text[] := array[
    'all', 'dating_notifications', 'dating_registration_reminder',
    'one_on_one_outreach', 'open_card_outreach'
  ];
  current_email text;
  confirmed_email text;
  address_lock bigint;
begin
  select nullif(lower(btrim(auth_user.email)), ''),
         case when auth_user.email_confirmed_at is not null
              then nullif(lower(btrim(auth_user.email)), '') end
    into current_email, confirmed_email
    from auth.users as auth_user
    where auth_user.id = p_user_id
    for update;

  if not found then
    return;
  end if;

  -- Take address locks in a fixed order after locking the auth row.
  for address_lock in
    select distinct hashtextextended(address || ':' || campaign, 871005) as lock_key
      from (
        select nullif(lower(btrim(email)), '') as address, campaign_key as campaign
          from public.email_marketing_unsubscribes
          where user_id = p_user_id and campaign_key = any(known_campaigns)
        union all
        select confirmed_email, campaign
          from unnest(known_campaigns) as campaigns(campaign)
      ) as affected
      where address is not null
      order by lock_key
  loop
    perform pg_advisory_xact_lock(address_lock);
  end loop;

  -- Keep opt-outs for previously used addresses when the account opts back in.
  update public.email_marketing_unsubscribes
    set user_id = null
    where user_id = p_user_id
      and campaign_key = any(known_campaigns)
      and nullif(lower(btrim(email)), '') is not null
      and lower(btrim(email)) is distinct from current_email;

  delete from public.email_marketing_unsubscribes
    where user_id = p_user_id and campaign_key = any(known_campaigns);

  if confirmed_email is not null then
    delete from public.email_marketing_unsubscribes
      where user_id is null and lower(btrim(email)) = confirmed_email
        and campaign_key = any(known_campaigns);

    -- The current address belongs to this account. Other accounts keep their UID preference.
    update public.email_marketing_unsubscribes
      set email = null
      where user_id <> p_user_id and lower(btrim(email)) = confirmed_email
        and campaign_key = any(known_campaigns);
  end if;
end;
$$;

revoke all on function public.record_email_marketing_unsubscribe(uuid, text, text, text, text, text, text)
  from public, anon, authenticated;
revoke all on function public.is_email_marketing_address_unsubscribed(text, text)
  from public, anon, authenticated;
revoke all on function public.get_email_marketing_unsubscribe_status(uuid)
  from public, anon, authenticated;
revoke all on function public.clear_email_marketing_unsubscribes(uuid)
  from public, anon, authenticated;

grant execute on function public.record_email_marketing_unsubscribe(uuid, text, text, text, text, text, text)
  to service_role;
grant execute on function public.is_email_marketing_address_unsubscribed(text, text)
  to service_role;
grant execute on function public.get_email_marketing_unsubscribe_status(uuid)
  to service_role;
grant execute on function public.clear_email_marketing_unsubscribes(uuid)
  to service_role;

commit;

notify pgrst, 'reload schema';
