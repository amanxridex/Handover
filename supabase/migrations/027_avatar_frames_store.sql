-- Migration 027: Special Circular Flashing Avatar Frames Store & Room Sync

alter table public.profiles
  add column if not exists equipped_frame_id text;

create table if not exists public.user_avatar_frames (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  frame_id text not null,
  price_diamonds integer not null check (price_diamonds >= 0),
  purchased_at timestamptz not null default now(),
  unique (profile_id, frame_id)
);

create index if not exists idx_user_avatar_frames_profile
  on public.user_avatar_frames (profile_id, purchased_at desc);

-- Canonical price table matching src/data/avatarFramesCatalog.js
create or replace function public.avatar_frame_price(p_frame_id text)
returns integer
language sql
immutable
as $$
  select case lower(trim(coalesce(p_frame_id, '')))
    when 'prism_halo' then 600
    when 'cyber_circuit' then 900
    when 'lightning_surge' then 1200
    when 'solar_flare' then 1500
    when 'neon_glitch' then 1800
    when 'golden_laurel' then 2500
    when 'galaxy_vortex' then 3200
    when 'void_eclipse' then 4000
    when 'audio_equalizer' then 5000
    when 'dragon_inferno' then 7500
    else null
  end;
$$;

create or replace function public.get_my_avatar_frames(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_bal integer := 5000;
  v_equipped text := '';
  v_owned jsonb := '[]'::jsonb;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select coalesce(diamonds, 5000), coalesce(equipped_frame_id, '')
  into v_bal, v_equipped
  from public.profiles
  where id = v_user_id;

  select coalesce(jsonb_agg(uaf.frame_id order by uaf.purchased_at asc), '[]'::jsonb)
  into v_owned
  from public.user_avatar_frames uaf
  where uaf.profile_id = v_user_id;

  return jsonb_build_object(
    'ok', true,
    'diamonds', coalesce(v_bal, 5000),
    'equipped_frame_id', coalesce(v_equipped, ''),
    'owned_frame_ids', v_owned
  );
end;
$$;

create or replace function public.buy_and_equip_avatar_frame(
  p_session_token text,
  p_frame_id text,
  p_auto_equip boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_fid text := lower(trim(coalesce(p_frame_id, '')));
  v_price integer;
  v_prof public.profiles%rowtype;
  v_already_owned boolean := false;
  v_new_bal integer := 0;
  v_next_eq text := '';
  v_owned jsonb := '[]'::jsonb;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  v_price := public.avatar_frame_price(v_fid);
  if v_price is null then
    return jsonb_build_object('ok', false, 'error', 'INVALID_FRAME');
  end if;

  select * into v_prof
  from public.profiles
  where id = v_user_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'PROFILE_NOT_FOUND');
  end if;

  select exists (
    select 1 from public.user_avatar_frames
    where profile_id = v_user_id and frame_id = v_fid
  ) into v_already_owned;

  if v_already_owned then
    perform set_config('handover.trusted_rpc', '1', true);
    if coalesce(p_auto_equip, true) then
      update public.profiles
      set equipped_frame_id = v_fid
      where id = v_user_id
      returning diamonds, coalesce(equipped_frame_id, '') into v_new_bal, v_next_eq;
    else
      v_new_bal := coalesce(v_prof.diamonds, 0);
      v_next_eq := coalesce(v_prof.equipped_frame_id, '');
    end if;

    select coalesce(jsonb_agg(uaf.frame_id order by uaf.purchased_at asc), '[]'::jsonb)
    into v_owned
    from public.user_avatar_frames uaf
    where uaf.profile_id = v_user_id;

    return jsonb_build_object(
      'ok', true,
      'already_owned', true,
      'purchased', false,
      'frame_id', v_fid,
      'price', 0,
      'diamonds', coalesce(v_new_bal, 0),
      'equipped_frame_id', coalesce(v_next_eq, ''),
      'owned_frame_ids', v_owned
    );
  end if;

  if coalesce(v_prof.diamonds, 0) < v_price then
    return jsonb_build_object(
      'ok', false,
      'error', 'INSUFFICIENT_DIAMONDS',
      'diamonds', coalesce(v_prof.diamonds, 0),
      'required', v_price
    );
  end if;

  insert into public.user_avatar_frames (profile_id, frame_id, price_diamonds)
  values (v_user_id, v_fid, v_price);

  perform set_config('handover.trusted_rpc', '1', true);

  update public.profiles
  set diamonds = coalesce(diamonds, 0) - v_price,
      equipped_frame_id = case
        when coalesce(p_auto_equip, true) then v_fid
        else equipped_frame_id
      end
  where id = v_user_id
  returning diamonds, coalesce(equipped_frame_id, '')
  into v_new_bal, v_next_eq;

  select coalesce(jsonb_agg(uaf.frame_id order by uaf.purchased_at asc), '[]'::jsonb)
  into v_owned
  from public.user_avatar_frames uaf
  where uaf.profile_id = v_user_id;

  return jsonb_build_object(
    'ok', true,
    'already_owned', false,
    'purchased', true,
    'frame_id', v_fid,
    'price', v_price,
    'diamonds', coalesce(v_new_bal, 0),
    'equipped_frame_id', coalesce(v_next_eq, ''),
    'owned_frame_ids', v_owned
  );
end;
$$;

create or replace function public.equip_avatar_frame(
  p_session_token text,
  p_frame_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_fid text := nullif(lower(trim(coalesce(p_frame_id, ''))), '');
  v_is_owned boolean := false;
  v_bal integer := 0;
  v_next_eq text := '';
  v_owned jsonb := '[]'::jsonb;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  if v_fid is not null then
    if public.avatar_frame_price(v_fid) is null then
      return jsonb_build_object('ok', false, 'error', 'INVALID_FRAME');
    end if;
    select exists (
      select 1 from public.user_avatar_frames
      where profile_id = v_user_id and frame_id = v_fid
    ) into v_is_owned;
    if not v_is_owned then
      return jsonb_build_object('ok', false, 'error', 'FRAME_NOT_OWNED');
    end if;
  end if;

  perform set_config('handover.trusted_rpc', '1', true);

  update public.profiles
  set equipped_frame_id = v_fid
  where id = v_user_id
  returning coalesce(diamonds, 0), coalesce(equipped_frame_id, '')
  into v_bal, v_next_eq;

  select coalesce(jsonb_agg(uaf.frame_id order by uaf.purchased_at asc), '[]'::jsonb)
  into v_owned
  from public.user_avatar_frames uaf
  where uaf.profile_id = v_user_id;

  return jsonb_build_object(
    'ok', true,
    'equipped_frame_id', coalesce(v_next_eq, ''),
    'diamonds', coalesce(v_bal, 0),
    'owned_frame_ids', v_owned
  );
end;
$$;

-- Include equipped_frame_id inside live room state (preserving 026 + 022 + 021 fields)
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
  v_my_frame_id text := '';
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

  if v_my_part.id is not null then
    update public.audio_room_participants
    set last_seen_at = now()
    where id = v_my_part.id;

    if v_room.empty_since is not null then
      update public.audio_rooms
      set empty_since = null
      where id = p_room_id
      returning * into v_room;
    end if;
  end if;

  select coalesce(diamonds, 10000), coalesce(equipped_frame_id, '')
  into v_my_diamonds, v_my_frame_id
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
      coalesce(pr.equipped_frame_id, '') as equipped_frame_id,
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
        coalesce(pr.equipped_frame_id, '') as equipped_frame_id,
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
        coalesce(pr.equipped_frame_id, '') as equipped_frame_id,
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
      'empty_since', v_room.empty_since,
      'created_at', v_room.created_at,
      'theme', coalesce(nullif(v_room.theme, ''), 'obsidian-ink'),
      'background_url', coalesce(v_room.background_url, '')
    ),
    'my_role', v_my_part.role,
    'my_muted', coalesce(v_my_part.is_muted, true),
    'my_diamonds', coalesce(v_my_diamonds, 10000),
    'my_equipped_frame_id', coalesce(v_my_frame_id, ''),
    'participants', v_participants,
    'join_requests', v_join_reqs,
    'speaker_requests', v_speaker_reqs,
    'my_speaker_request', v_my_speaker_req
  );
end;
$$;

-- Include equipped_frame_id inside lobby speaker previews
create or replace function public.list_public_audio_rooms_fast()
returns jsonb
language sql
security definer
set search_path = public, extensions
as $$
  select coalesce(jsonb_agg(row_obj order by coalesce(is_permanent, false) desc, created_at desc), '[]'::jsonb)
  from (
    select
      r.id,
      r.room_code,
      r.name,
      r.visibility,
      r.host_id,
      r.status,
      coalesce(r.is_permanent, false) as is_permanent,
      r.empty_since,
      coalesce(nullif(r.theme, ''), 'obsidian-ink') as theme,
      coalesce(r.background_url, '') as background_url,
      r.created_at,
      p.full_name as host_name,
      p.username as host_username,
      coalesce(p.equipped_frame_id, '') as host_equipped_frame_id,
      public.compact_media_ref(p.avatar_url, p.id, 'avatar') as host_avatar,
      coalesce((
        select count(*)::integer
        from public.audio_room_participants arp
        where arp.room_id = r.id and arp.is_connected = true
      ), 0) as participant_count,
      coalesce((
        select count(*)::integer
        from public.audio_room_participants arp
        where arp.room_id = r.id and arp.is_connected = true and arp.role in ('host', 'admin', 'speaker')
      ), 0) as speakers_count,
      coalesce((
        select jsonb_agg(sp_obj)
        from (
          select
            sp.user_id,
            sp.role,
            sp.is_muted,
            sp_prof.full_name,
            sp_prof.username,
            coalesce(sp_prof.equipped_frame_id, '') as equipped_frame_id,
            public.compact_media_ref(sp_prof.avatar_url, sp_prof.id, 'avatar') as avatar_url
          from public.audio_room_participants sp
          join public.profiles sp_prof on sp_prof.id = sp.user_id
          where sp.room_id = r.id
            and sp.is_connected = true
            and sp.role in ('host', 'admin', 'speaker')
          order by
            case sp.role when 'host' then 1 when 'admin' then 2 else 3 end,
            sp.joined_at asc
          limit 4
        ) as sp_obj
      ), '[]'::jsonb) as speakers_preview
    from public.audio_rooms r
    join public.profiles p on p.id = r.host_id
    where r.status = 'live'
      and r.visibility = 'public'
      and (
        coalesce(r.is_permanent, false) = true
        or r.empty_since is null
        or r.empty_since > now() - interval '5 minutes'
      )
    order by coalesce(r.is_permanent, false) desc, r.created_at desc
    limit 30
  ) as row_obj;
$$;

-- Include equipped_frame_id inside ParticipantProfileDrawer lookup
create or replace function public.get_room_participant_profile(
  p_session_token text,
  p_room_id uuid,
  p_target_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_viewer_id uuid;
  v_prof public.profiles%rowtype;
  v_part public.audio_room_participants%rowtype;
  v_busy boolean;
begin
  v_viewer_id := public.verify_session_token(p_session_token);
  if v_viewer_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  perform public.expire_overdue_private_call_requests_internal();

  select * into v_prof from public.profiles where id = p_target_user_id;
  if not found then
    raise exception 'PROFILE_NOT_FOUND';
  end if;

  select * into v_part
  from public.audio_room_participants
  where room_id = p_room_id and user_id = p_target_user_id and is_connected = true;

  v_busy := public.is_user_busy_for_call(p_target_user_id);

  return jsonb_build_object(
    'id', v_prof.id,
    'full_name', v_prof.full_name,
    'username', v_prof.username,
    'avatar_url', public.compact_media_ref(v_prof.avatar_url, v_prof.id, 'avatar'),
    'bio', coalesce(v_prof.bio, v_prof.company_pitch, ''),
    'online', coalesce(v_part.is_connected, false),
    'room_role', coalesce(v_part.role, 'listener'),
    'is_busy', v_busy,
    'equipped_frame_id', coalesce(v_prof.equipped_frame_id, '')
  );
end;
$$;

grant execute on function public.avatar_frame_price(text) to anon, authenticated;
grant execute on function public.get_my_avatar_frames(text) to anon, authenticated;
grant execute on function public.buy_and_equip_avatar_frame(text, text, boolean) to anon, authenticated;
grant execute on function public.equip_avatar_frame(text, text) to anon, authenticated;
