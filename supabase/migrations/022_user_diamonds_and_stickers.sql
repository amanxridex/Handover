-- Migration 022: Grant 10,000 Diamonds to every existing user + atomic sticker spend RPC + profile/session diamonds

alter table public.profiles
  add column if not exists diamonds integer not null default 10000;

-- Grant 10,000 diamonds to every existing user currently on the platform (via trusted RPC context)
do $$
begin
  perform set_config('handover.trusted_rpc', '1', true);
  update public.profiles
  set diamonds = 10000;
end $$;

alter table public.profiles
  drop constraint if exists profiles_diamonds_nonnegative;

alter table public.profiles
  add constraint profiles_diamonds_nonnegative check (diamonds >= 0);

-- Re-create session RPCs cleanly so diamonds integer is returned on register, login & resume
drop function if exists public.register_user_session(text, text, text, text, text, text, text, boolean, text, text, text, text[], text);
create or replace function public.register_user_session(
  p_full_name text,
  p_username text,
  p_password text,
  p_avatar_url text default null,
  p_role text default 'creator',
  p_company_name text default null,
  p_company_logo_url text default null,
  p_has_website boolean default null,
  p_website_url text default null,
  p_company_pitch text default null,
  p_sector text default null,
  p_content_types text[] default '{}',
  p_instagram_handle text default null
)
returns table (
  id uuid,
  full_name text,
  username text,
  avatar_url text,
  bio text,
  role text,
  company_name text,
  company_logo_url text,
  has_website boolean,
  website_url text,
  company_pitch text,
  sector text,
  content_types text[],
  instagram_handle text,
  onboarding_completed boolean,
  diamonds integer,
  session_token text
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_clean_username text := lower(trim(coalesce(p_username, '')));
  v_profile_id uuid;
  v_session_token text;
begin
  if length(v_clean_username) < 3 or v_clean_username !~ '^[a-z0-9_]{3,20}$' then
    raise exception 'INVALID_USERNAME';
  end if;

  if length(coalesce(p_password, '')) < 6 then
    raise exception 'WEAK_PASSWORD';
  end if;

  if not public.is_username_available(v_clean_username) then
    raise exception 'USERNAME_TAKEN' using errcode = '23505';
  end if;

  perform set_config('handover.trusted_rpc', '1', true);

  insert into public.profiles (
    full_name, username, avatar_url, role, company_name, company_logo_url,
    has_website, website_url, company_pitch, sector, content_types, instagram_handle, onboarding_completed, diamonds
  )
  values (
    trim(p_full_name), v_clean_username, p_avatar_url, p_role, p_company_name, p_company_logo_url,
    p_has_website, p_website_url, p_company_pitch, p_sector, coalesce(p_content_types, '{}'), p_instagram_handle, true, 10000
  )
  returning public.profiles.id into v_profile_id;

  insert into public.profile_credentials (profile_id, password_hash)
  values (v_profile_id, crypt(p_password, gen_salt('bf')));

  v_session_token := public.issue_session_token(v_profile_id);

  return query
  select
    pr.id, pr.full_name, pr.username, pr.avatar_url, pr.bio, pr.role,
    pr.company_name, pr.company_logo_url, pr.has_website, pr.website_url,
    pr.company_pitch, pr.sector, pr.content_types, pr.instagram_handle,
    pr.onboarding_completed, coalesce(pr.diamonds, 10000)::integer, v_session_token
  from public.profiles pr
  where pr.id = v_profile_id;
end;
$$;

drop function if exists public.login_user_session(text, text);
create or replace function public.login_user_session(
  p_username text,
  p_password text
)
returns table (
  id uuid,
  full_name text,
  username text,
  avatar_url text,
  bio text,
  role text,
  company_name text,
  company_logo_url text,
  has_website boolean,
  website_url text,
  company_pitch text,
  sector text,
  content_types text[],
  instagram_handle text,
  onboarding_completed boolean,
  diamonds integer,
  session_token text
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_clean_username text := lower(trim(regexp_replace(coalesce(p_username, ''), '^@+', '')));
  v_profile_id uuid;
  v_session_token text;
begin
  if v_clean_username = '' or coalesce(p_password, '') = '' then
    return;
  end if;

  select pr.id into v_profile_id
  from public.profiles pr
  join public.profile_credentials pc on pc.profile_id = pr.id
  where lower(trim(pr.username)) = v_clean_username
    and pc.password_hash = crypt(p_password, pc.password_hash)
  limit 1;

  if v_profile_id is null then
    return;
  end if;

  v_session_token := public.issue_session_token(v_profile_id);

  return query
  select
    pr.id,
    pr.full_name,
    pr.username,
    public.compact_media_ref(pr.avatar_url, pr.id, 'avatar') as avatar_url,
    pr.bio,
    pr.role,
    pr.company_name,
    public.compact_media_ref(pr.company_logo_url, pr.id, 'logo') as company_logo_url,
    pr.has_website,
    pr.website_url,
    pr.company_pitch,
    pr.sector,
    pr.content_types,
    pr.instagram_handle,
    pr.onboarding_completed,
    coalesce(pr.diamonds, 10000)::integer,
    v_session_token
  from public.profiles pr
  where pr.id = v_profile_id;
end;
$$;

drop function if exists public.validate_session(text);
create or replace function public.validate_session(p_session_token text)
returns table (
  id uuid,
  full_name text,
  username text,
  avatar_url text,
  bio text,
  role text,
  company_name text,
  company_logo_url text,
  has_website boolean,
  website_url text,
  company_pitch text,
  sector text,
  content_types text[],
  instagram_handle text,
  onboarding_completed boolean,
  diamonds integer
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_profile_id uuid;
begin
  v_profile_id := public.verify_session_token(p_session_token);
  if v_profile_id is null then
    return;
  end if;

  return query
  select
    pr.id,
    pr.full_name,
    pr.username,
    public.compact_media_ref(pr.avatar_url, pr.id, 'avatar') as avatar_url,
    pr.bio,
    pr.role,
    pr.company_name,
    public.compact_media_ref(pr.company_logo_url, pr.id, 'logo') as company_logo_url,
    pr.has_website,
    pr.website_url,
    pr.company_pitch,
    pr.sector,
    pr.content_types,
    pr.instagram_handle,
    pr.onboarding_completed,
    coalesce(pr.diamonds, 10000)::integer
  from public.profiles pr
  where pr.id = v_profile_id and pr.onboarding_completed = true;
end;
$$;

-- Include caller's live diamonds inside get_audio_room_state_internal
create or replace function public.get_audio_room_state_internal(
  p_room_id uuid,
  p_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_room public.audio_rooms%rowtype;
  v_my_part public.audio_room_participants%rowtype;
  v_my_diamonds integer := 10000;
  v_participants jsonb;
  v_join_reqs jsonb := '[]'::jsonb;
  v_speaker_reqs jsonb := '[]'::jsonb;
  v_my_speaker_req jsonb := 'null'::jsonb;
begin
  perform public.expire_overdue_speaker_requests_internal(p_room_id);

  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found then
    raise exception 'ROOM_NOT_FOUND';
  end if;

  select * into v_my_part
  from public.audio_room_participants
  where room_id = p_room_id and user_id = p_user_id and is_connected = true;

  if not found and v_room.status = 'live' then
    raise exception 'NOT_IN_ROOM';
  end if;

  select coalesce(diamonds, 10000) into v_my_diamonds
  from public.profiles
  where id = p_user_id;

  select coalesce(jsonb_agg(p_obj order by role_rank, joined_at asc), '[]'::jsonb)
  into v_participants
  from (
    select
      arp.user_id,
      arp.role,
      arp.is_muted,
      arp.is_speaking,
      arp.joined_at,
      pr.full_name,
      pr.username,
      public.compact_media_ref(pr.avatar_url, pr.id, 'avatar') as avatar_url,
      case arp.role
        when 'host' then 1
        when 'admin' then 2
        when 'speaker' then 3
        else 4
      end as role_rank
    from public.audio_room_participants arp
    join public.profiles pr on pr.id = arp.user_id
    where arp.room_id = p_room_id and arp.is_connected = true
  ) as p_obj;

  if v_my_part.role in ('host', 'admin') then
    select coalesce(jsonb_agg(j_obj order by created_at asc), '[]'::jsonb)
    into v_join_reqs
    from (
      select
        jr.id,
        jr.user_id,
        jr.created_at,
        pr.full_name,
        pr.username,
        public.compact_media_ref(pr.avatar_url, pr.id, 'avatar') as avatar_url
      from public.audio_room_join_requests jr
      join public.profiles pr on pr.id = jr.user_id
      where jr.room_id = p_room_id and jr.status = 'pending'
    ) as j_obj;

    select coalesce(jsonb_agg(s_obj order by created_at asc), '[]'::jsonb)
    into v_speaker_reqs
    from (
      select
        sr.id,
        sr.user_id,
        sr.expires_at,
        greatest(0, floor(extract(epoch from (sr.expires_at - now())) * 1000))::integer as remaining_ms,
        sr.created_at,
        pr.full_name,
        pr.username,
        public.compact_media_ref(pr.avatar_url, pr.id, 'avatar') as avatar_url
      from public.audio_room_speaker_requests sr
      join public.profiles pr on pr.id = sr.user_id
      where sr.room_id = p_room_id and sr.status = 'pending'
    ) as s_obj;
  end if;

  select jsonb_build_object(
    'id', sr.id,
    'status', sr.status,
    'expires_at', sr.expires_at,
    'remaining_ms', greatest(0, floor(extract(epoch from (sr.expires_at - now())) * 1000))::integer
  )
  into v_my_speaker_req
  from public.audio_room_speaker_requests sr
  where sr.room_id = p_room_id and sr.user_id = p_user_id
  order by sr.created_at desc
  limit 1;

  return jsonb_build_object(
    'room', jsonb_build_object(
      'id', v_room.id,
      'room_code', v_room.room_code,
      'name', v_room.name,
      'visibility', v_room.visibility,
      'host_id', v_room.host_id,
      'status', v_room.status,
      'is_permanent', coalesce(v_room.is_permanent, false),
      'created_at', v_room.created_at,
      'theme', coalesce(nullif(v_room.theme, ''), 'obsidian-ink'),
      'background_url', coalesce(v_room.background_url, '')
    ),
    'my_role', v_my_part.role,
    'my_muted', coalesce(v_my_part.is_muted, true),
    'my_diamonds', coalesce(v_my_diamonds, 10000),
    'participants', v_participants,
    'join_requests', v_join_reqs,
    'speaker_requests', v_speaker_reqs,
    'my_speaker_request', v_my_speaker_req
  );
end;
$$;

create or replace function public.get_my_diamond_balance(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_bal integer := 10000;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select coalesce(diamonds, 10000) into v_bal
  from public.profiles
  where id = v_user_id;

  return jsonb_build_object('ok', true, 'diamonds', coalesce(v_bal, 10000));
end;
$$;

-- Server-authoritative atomic spend RPC for room stickers
create or replace function public.spend_diamonds_for_room_sticker(
  p_session_token text,
  p_room_id uuid,
  p_sticker_id text,
  p_cost integer default null,
  p_target_user_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_sid text := lower(trim(coalesce(p_sticker_id, '')));
  v_cost integer;
  v_cur integer;
  v_next integer;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  -- Canonical price table matching src/data/roomStickers.js
  v_cost := case v_sid
    when 'wave' then 5
    when 'clap' then 5
    when 'fire' then 10
    when '100' then 10
    when 'tears-of-joy' then 10
    when 'red-heart' then 10
    when 'salute' then 10
    when 'eyes' then 10
    when 'poo' then 10
    when 'party' then 15
    when 'party-face' then 15
    when 'clown' then 15
    when 'rofl' then 15
    when 'skull' then 15
    when 'zany' then 15
    when 'heart-eyes' then 15
    when 'heart-arrow' then 20
    when 'mind-blown' then 20
    when 'shush' then 20
    when 'ghost' then 20
    when 'kiss' then 25
    when 'devil' then 25
    when 'alien' then 25
    when 'angel' then 30
    when 'champagne' then 35
    when 'sparkle-star' then 40
    when 'star' then 50
    when 'lightning' then 75
    when 'sunglasses' then 75
    when 'gem' then 100
    when 'rocket' then 100
    when 'crown' then 150
    when 'trophy' then 200
    when 'money-wings' then 250
    when 'unicorn' then 300
    when 'dragon' then 500
    else least(5000, greatest(1, coalesce(p_cost, 10)))
  end;

  perform set_config('handover.trusted_rpc', '1', true);

  update public.profiles
  set diamonds = coalesce(diamonds, 10000) - v_cost
  where id = v_user_id
    and coalesce(diamonds, 10000) >= v_cost
  returning diamonds into v_next;

  if not found then
    select coalesce(diamonds, 0) into v_cur from public.profiles where id = v_user_id;
    return jsonb_build_object(
      'ok', false,
      'error', 'INSUFFICIENT_DIAMONDS',
      'diamonds', coalesce(v_cur, 0),
      'required', v_cost
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'diamonds', v_next,
    'spent', v_cost,
    'sticker_id', v_sid
  );
end;
$$;

grant execute on function public.register_user_session(text, text, text, text, text, text, text, boolean, text, text, text, text[], text) to anon, authenticated;
grant execute on function public.login_user_session(text, text) to anon, authenticated;
grant execute on function public.validate_session(text) to anon, authenticated;
grant execute on function public.get_my_diamond_balance(text) to anon, authenticated;
grant execute on function public.spend_diamonds_for_room_sticker(text, uuid, text, integer, uuid) to anon, authenticated;
