-- Migration 026: Empty Room Detection (WS + Heartbeat Presence) & 5-Minute Continuous Empty Auto-End
-- Non-permanent rooms with 0 active users for 5 straight minutes auto-end cleanly.
-- Permanent room (Official Support Room, is_permanent = true) NEVER auto-ends.

alter table public.audio_rooms
  add column if not exists empty_since timestamptz;

alter table public.audio_room_participants
  add column if not exists last_seen_at timestamptz;

update public.audio_room_participants
set last_seen_at = coalesce(joined_at, now())
where last_seen_at is null;

alter table public.audio_room_participants
  alter column last_seen_at set default now(),
  alter column last_seen_at set not null;

create index if not exists idx_audio_rooms_live_empty_since
  on public.audio_rooms (empty_since)
  where status = 'live' and empty_since is not null;

-- Anchor empty_since for any existing live non-permanent room currently with 0 connected rows
update public.audio_rooms r
set empty_since = coalesce(r.empty_since, r.created_at, now())
where r.status = 'live'
  and coalesce(r.is_permanent, false) = false
  and not exists (
    select 1
    from public.audio_room_participants arp
    where arp.room_id = r.id and arp.is_connected = true
  );

-- 1. Preserve 022 diamonds + 021 permanence + touch last_seen_at & clear empty_since when active participant polls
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
      'empty_since', v_room.empty_since,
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

-- 2. Update create_audio_room: start 5m empty timer on previously solo rooms when host leaves them
create or replace function public.create_audio_room(
  p_session_token text,
  p_name text,
  p_visibility text default 'public'
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_clean_name text;
  v_vis text;
  v_code char(8);
  v_room public.audio_rooms%rowtype;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  v_clean_name := trim(coalesce(p_name, ''));
  if length(v_clean_name) = 0 then
    raise exception 'ROOM_NAME_REQUIRED';
  end if;

  v_vis := lower(trim(coalesce(p_visibility, 'public')));
  if v_vis not in ('public', 'private') then
    raise exception 'INVALID_VISIBILITY';
  end if;

  update public.audio_room_participants arp
  set is_connected = false,
      is_muted = true,
      is_speaking = false,
      left_at = coalesce(arp.left_at, now())
  where arp.user_id = v_user_id
    and arp.is_connected = true
    and not exists (
      select 1
      from public.audio_room_participants other_p
      where other_p.room_id = arp.room_id
        and other_p.user_id <> v_user_id
        and other_p.is_connected = true
    );

  update public.audio_rooms r
  set empty_since = coalesce(r.empty_since, now())
  where r.status = 'live'
    and coalesce(r.is_permanent, false) = false
    and not exists (
      select 1
      from public.audio_room_participants arp
      where arp.room_id = r.id
        and arp.is_connected = true
    );

  v_code := public.generate_unique_audio_room_code();

  insert into public.audio_rooms (room_code, name, visibility, host_id, status, empty_since)
  values (v_code, v_clean_name, v_vis, v_user_id, 'live', null)
  returning * into v_room;

  insert into public.audio_room_participants (room_id, user_id, role, is_muted, is_speaking, is_connected, last_seen_at)
  values (v_room.id, v_user_id, 'host', true, false, true, now());

  return jsonb_build_object(
    'id', v_room.id,
    'room_code', v_room.room_code,
    'name', v_room.name,
    'visibility', v_room.visibility,
    'host_id', v_room.host_id,
    'status', v_room.status,
    'is_permanent', false,
    'created_at', v_room.created_at,
    'room_state', public.get_audio_room_state_internal(v_room.id, v_user_id)
  );
end;
$$;

-- 3. Update join_audio_room: clear empty_since & refresh last_seen_at on rejoin/join
create or replace function public.join_audio_room(p_session_token text, p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_room public.audio_rooms%rowtype;
  v_existing public.audio_room_participants%rowtype;
  v_accepted boolean;
  v_role text;
  v_is_perm boolean;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found then
    raise exception 'ROOM_CLOSED';
  end if;

  v_is_perm := coalesce(v_room.is_permanent, false);
  if v_room.status <> 'live' then
    if v_is_perm then
      update public.audio_rooms
      set status = 'live', ended_at = null, empty_since = null
      where id = p_room_id
      returning * into v_room;
    else
      raise exception 'ROOM_CLOSED';
    end if;
  end if;

  select * into v_existing
  from public.audio_room_participants
  where room_id = p_room_id and user_id = v_user_id;

  if v_room.visibility = 'private' and v_room.host_id <> v_user_id then
    select exists (
      select 1 from public.audio_room_join_requests
      where room_id = p_room_id and user_id = v_user_id and status = 'accepted'
    ) into v_accepted;
    if not v_accepted and v_existing.id is null then
      raise exception 'PRIVATE_APPROVAL_REQUIRED';
    end if;
  end if;

  if v_room.host_id = v_user_id then
    v_role := 'host';
  elsif v_is_perm and v_existing.id is not null and v_existing.role = 'admin' then
    v_role := 'admin';
  elsif v_existing.id is not null and v_existing.role in ('admin', 'speaker') and v_existing.is_connected then
    v_role := v_existing.role;
  else
    v_role := 'listener';
  end if;

  insert into public.audio_room_participants (
    room_id, user_id, role, is_muted, is_speaking, is_connected, joined_at, left_at, last_seen_at
  )
  values (
    p_room_id, v_user_id, v_role, true, false, true, now(), null, now()
  )
  on conflict (room_id, user_id) do update
  set role = case
        when v_room.host_id = v_user_id then 'host'
        when v_is_perm and audio_room_participants.role = 'admin' then 'admin'
        when audio_room_participants.is_connected and audio_room_participants.role in ('admin', 'speaker') then audio_room_participants.role
        else 'listener'
      end,
      is_muted = true,
      is_speaking = false,
      is_connected = true,
      left_at = null,
      last_seen_at = now();

  update public.audio_rooms
  set empty_since = null
  where id = p_room_id and empty_since is not null;

  return jsonb_build_object(
    'ok', true,
    'room_id', p_room_id,
    'role', v_role,
    'room_state', public.get_audio_room_state_internal(p_room_id, v_user_id)
  );
end;
$$;

-- 4. Touch last_seen_at & clear empty_since inside update_audio_room_mic_state
create or replace function public.update_audio_room_mic_state(
  p_session_token text,
  p_room_id uuid,
  p_is_muted boolean,
  p_is_speaking boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_role text;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select role into v_role
  from public.audio_room_participants
  where room_id = p_room_id and user_id = v_user_id and is_connected = true;

  if v_role is null then
    raise exception 'NOT_IN_ROOM';
  end if;

  if v_role = 'listener' and (not p_is_muted or p_is_speaking) then
    raise exception 'LISTENER_CANNOT_PUBLISH_AUDIO' using errcode = '42501';
  end if;

  update public.audio_room_participants
  set is_muted = p_is_muted,
      is_speaking = case when p_is_muted then false else p_is_speaking end,
      last_seen_at = now()
  where room_id = p_room_id and user_id = v_user_id;

  update public.audio_rooms
  set empty_since = null
  where id = p_room_id and empty_since is not null;

  return jsonb_build_object('ok', true, 'is_muted', p_is_muted);
end;
$$;

-- 5. Start 5m empty timer if moderate_room_participant removes the last person
create or replace function public.moderate_room_participant(
  p_session_token text,
  p_room_id uuid,
  p_target_user_id uuid,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_actor_id uuid;
  v_room public.audio_rooms%rowtype;
  v_actor_role text;
  v_target_role text;
  v_act text;
  v_remaining integer := 0;
begin
  v_actor_id := public.verify_session_token(p_session_token);
  if v_actor_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found then
    raise exception 'ROOM_NOT_FOUND';
  end if;

  v_act := lower(trim(coalesce(p_action, '')));

  select role into v_actor_role
  from public.audio_room_participants
  where room_id = p_room_id and user_id = v_actor_id and is_connected = true;

  if v_actor_role not in ('host', 'admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select role into v_target_role
  from public.audio_room_participants
  where room_id = p_room_id and user_id = p_target_user_id and is_connected = true;

  if v_target_role is null then
    raise exception 'TARGET_NOT_FOUND';
  end if;

  if v_actor_role = 'admin' and v_target_role in ('host', 'admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if v_act = 'mute_speaker' then
    update public.audio_room_participants
    set is_muted = true, is_speaking = false
    where room_id = p_room_id and user_id = p_target_user_id;

  elsif v_act = 'promote_speaker' then
    if v_target_role = 'listener' then
      update public.audio_room_participants
      set role = 'speaker', is_muted = true, is_speaking = false
      where room_id = p_room_id and user_id = p_target_user_id;

      update public.audio_room_speaker_requests
      set status = 'accepted', resolved_by = v_actor_id, resolved_at = now()
      where room_id = p_room_id and user_id = p_target_user_id and status = 'pending';

      insert into public.audio_room_notifications (recipient_id, actor_id, room_id, type, message)
      values (p_target_user_id, v_actor_id, p_room_id, 'promoted_to_speaker', 'You were invited to the Stage as a Speaker.');
    end if;

  elsif v_act = 'move_to_audience' then
    if v_target_role = 'host' then
      raise exception 'CANNOT_DEMOTE_HOST';
    end if;
    update public.audio_room_participants
    set role = 'listener', is_muted = true, is_speaking = false
    where room_id = p_room_id and user_id = p_target_user_id;

    insert into public.audio_room_notifications (recipient_id, actor_id, room_id, type, message)
    values (p_target_user_id, v_actor_id, p_room_id, 'moved_to_audience', 'You were moved back to the Audience.');

  elsif v_act = 'remove_participant' then
    if v_target_role = 'host' then
      raise exception 'CANNOT_REMOVE_HOST';
    end if;
    update public.audio_room_participants
    set is_connected = false, is_muted = true, is_speaking = false, left_at = now()
    where room_id = p_room_id and user_id = p_target_user_id;

    update public.audio_room_speaker_requests
    set status = 'cancelled', resolved_at = now()
    where room_id = p_room_id and user_id = p_target_user_id and status = 'pending';

    insert into public.audio_room_notifications (recipient_id, actor_id, room_id, type, message)
    values (p_target_user_id, v_actor_id, p_room_id, 'participant_removed', 'You were removed from the room.');

    select count(*)::integer into v_remaining
    from public.audio_room_participants
    where room_id = p_room_id and is_connected = true;

    if v_remaining = 0 and coalesce(v_room.is_permanent, false) = false then
      update public.audio_rooms
      set empty_since = coalesce(empty_since, now())
      where id = p_room_id and status = 'live';
    end if;

  elsif v_act = 'grant_admin' then
    if v_actor_role <> 'host' then
      raise exception 'HOST_ONLY' using errcode = '42501';
    end if;
    if v_target_role = 'host' then
      raise exception 'CANNOT_CHANGE_HOST_ROLE';
    end if;
    update public.audio_room_participants
    set role = 'admin', is_muted = true
    where room_id = p_room_id and user_id = p_target_user_id;

    insert into public.audio_room_notifications (recipient_id, actor_id, room_id, type, message)
    values (p_target_user_id, v_actor_id, p_room_id, 'granted_admin', 'You were promoted to Room Admin.');

  elsif v_act = 'revoke_admin' then
    if v_actor_role <> 'host' then
      raise exception 'HOST_ONLY' using errcode = '42501';
    end if;
    update public.audio_room_participants
    set role = 'speaker'
    where room_id = p_room_id and user_id = p_target_user_id and role = 'admin';

  elsif v_act = 'transfer_host' then
    if v_actor_role <> 'host' then
      raise exception 'HOST_ONLY' using errcode = '42501';
    end if;
    if coalesce(v_room.is_permanent, false) then
      raise exception 'PERMANENT_HOST_LOCKED' using errcode = '42501';
    end if;
    update public.audio_rooms set host_id = p_target_user_id where id = p_room_id;
    update public.audio_room_participants set role = 'host' where room_id = p_room_id and user_id = p_target_user_id;
    update public.audio_room_participants set role = 'admin' where room_id = p_room_id and user_id = v_actor_id;

  else
    raise exception 'UNKNOWN_ACTION';
  end if;

  insert into public.audio_room_moderation_events (room_id, actor_id, target_user_id, action)
  values (p_room_id, v_actor_id, p_target_user_id, v_act);

  return jsonb_build_object('ok', true, 'action', v_act, 'target_user_id', p_target_user_id);
end;
$$;

-- 6. leave_audio_room: keep room live with empty_since = now() so empty rooms stay joinable for 5m before auto-end
create or replace function public.leave_audio_room(
  p_session_token text,
  p_room_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_remaining integer := 0;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  update public.audio_room_participants
  set is_connected = false, is_muted = true, is_speaking = false, left_at = now()
  where room_id = p_room_id and user_id = v_user_id;

  update public.audio_room_speaker_requests
  set status = 'cancelled', resolved_at = now()
  where room_id = p_room_id and user_id = v_user_id and status = 'pending';

  select count(*)::integer into v_remaining
  from public.audio_room_participants
  where room_id = p_room_id and is_connected = true;

  if v_remaining = 0 then
    update public.audio_rooms
    set empty_since = coalesce(empty_since, now())
    where id = p_room_id
      and status = 'live'
      and coalesce(is_permanent, false) = false;
  else
    update public.audio_rooms
    set empty_since = null
    where id = p_room_id and empty_since is not null;
  end if;

  return jsonb_build_object('ok', true, 'remaining', v_remaining);
end;
$$;

-- 7. Show live public rooms (including during their 5m empty grace window) + include empty_since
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

create or replace function public.search_audio_rooms(p_session_token text, p_query text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_q text;
  v_is_exact_code boolean;
  v_rl public.audio_room_search_rate_limits%rowtype;
  v_rows jsonb;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  insert into public.audio_room_search_rate_limits (user_id, window_start, request_count)
  values (v_user_id, now(), 1)
  on conflict (user_id) do update
  set
    window_start = case
      when audio_room_search_rate_limits.window_start < now() - interval '60 seconds' then now()
      else audio_room_search_rate_limits.window_start
    end,
    request_count = case
      when audio_room_search_rate_limits.window_start < now() - interval '60 seconds' then 1
      else audio_room_search_rate_limits.request_count + 1
    end
  returning * into v_rl;

  if v_rl.request_count > 25 then
    raise exception 'RATE_LIMITED';
  end if;

  v_q := trim(coalesce(p_query, ''));
  if length(v_q) = 0 then
    return '[]'::jsonb;
  end if;

  v_is_exact_code := v_q ~ '^[0-9]{8}$';

  select coalesce(jsonb_agg(row_obj order by coalesce(is_permanent, false) desc, created_at desc), '[]'::jsonb)
  into v_rows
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
      r.created_at,
      p.full_name as host_name,
      p.username as host_username,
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
      ), 0) as speakers_count
    from public.audio_rooms r
    join public.profiles p on p.id = r.host_id
    where r.status = 'live'
      and (
        coalesce(r.is_permanent, false) = true
        or r.empty_since is null
        or r.empty_since > now() - interval '5 minutes'
      )
      and (
        (r.visibility = 'public' and (
          (v_is_exact_code and r.room_code = v_q)
          or r.name ilike '%' || v_q || '%'
        ))
        or (r.visibility = 'private' and v_is_exact_code and r.room_code = v_q)
      )
  ) as row_obj;

  return v_rows;
end;
$$;

-- 8. Server-only WS/heartbeat presence sync & stale participant cleanup
create or replace function public.sync_room_ws_presence_internal(
  p_active_pairs jsonb default '[]'::jsonb,
  p_prune_stale boolean default true,
  p_stale_seconds integer default 75
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_pruned_rooms uuid[] := '{}';
  v_safe_stale integer := greatest(30, least(300, coalesce(p_stale_seconds, 75)));
begin
  if current_setting('handover.room_worker', true) is distinct from '1' then
    raise exception 'ROOM_WORKER_ONLY' using errcode = '42501';
  end if;

  -- Refresh last_seen_at for participants with a live WebSocket subscription
  if jsonb_typeof(p_active_pairs) = 'array' and jsonb_array_length(p_active_pairs) > 0 then
    with active_ws as (
      select distinct
        (elem->>'room_id')::uuid as room_id,
        (elem->>'user_id')::uuid as user_id
      from jsonb_array_elements(p_active_pairs) as elem
      where (elem->>'room_id') ~ '^[0-9a-fA-F-]{36}$'
        and (elem->>'user_id') ~ '^[0-9a-fA-F-]{36}$'
    ),
    touched_parts as (
      update public.audio_room_participants arp
      set last_seen_at = now()
      from active_ws aw
      where arp.room_id = aw.room_id
        and arp.user_id = aw.user_id
        and arp.is_connected = true
      returning arp.room_id
    )
    update public.audio_rooms r
    set empty_since = null
    where r.status = 'live'
      and r.empty_since is not null
      and r.id in (select room_id from touched_parts);
  end if;

  -- Mark disconnected zombie participants who have neither active WS nor recent HTTP heartbeat
  if p_prune_stale then
    with active_ws as (
      select distinct
        (elem->>'room_id')::uuid as room_id,
        (elem->>'user_id')::uuid as user_id
      from jsonb_array_elements(coalesce(p_active_pairs, '[]'::jsonb)) as elem
      where jsonb_typeof(p_active_pairs) = 'array'
        and (elem->>'room_id') ~ '^[0-9a-fA-F-]{36}$'
        and (elem->>'user_id') ~ '^[0-9a-fA-F-]{36}$'
    ),
    stale_parts as (
      update public.audio_room_participants arp
      set is_connected = false,
          is_muted = true,
          is_speaking = false,
          left_at = coalesce(arp.left_at, arp.last_seen_at, now())
      from public.audio_rooms r
      where arp.room_id = r.id
        and r.status = 'live'
        and arp.is_connected = true
        and coalesce(arp.last_seen_at, arp.joined_at, now()) < now() - make_interval(secs => v_safe_stale)
        and not exists (
          select 1 from active_ws aw
          where aw.room_id = arp.room_id and aw.user_id = arp.user_id
        )
      returning arp.id as part_id, arp.room_id, arp.user_id, arp.last_seen_at
    ),
    cancelled_reqs as (
      update public.audio_room_speaker_requests sr
      set status = 'cancelled', resolved_at = now()
      from stale_parts sp
      where sr.room_id = sp.room_id
        and sr.user_id = sp.user_id
        and sr.status = 'pending'
    ),
    affected as (
      select sp.room_id, max(sp.last_seen_at) as last_seen
      from stale_parts sp
      group by sp.room_id
    ),
    marked_empty as (
      update public.audio_rooms r
      set empty_since = coalesce(r.empty_since, least(now(), greatest(r.created_at, af.last_seen)), now())
      from affected af
      where r.id = af.room_id
        and r.status = 'live'
        and coalesce(r.is_permanent, false) = false
        and not exists (
          select 1 from public.audio_room_participants arp2
          where arp2.room_id = r.id
            and arp2.is_connected = true
            and not exists (
              select 1 from stale_parts sp2 where sp2.part_id = arp2.id
            )
        )
      returning r.id
    )
    select coalesce(array_agg(distinct af.room_id), '{}')
    into v_pruned_rooms
    from affected af;
  end if;

  -- Safety consistency pass: ensure any live room with >0 connected users has empty_since = null
  update public.audio_rooms r
  set empty_since = null
  where r.status = 'live'
    and r.empty_since is not null
    and exists (
      select 1 from public.audio_room_participants arp
      where arp.room_id = r.id and arp.is_connected = true
    );

  -- Safety consistency pass: ensure any live non-permanent room with 0 connected users has empty_since set
  update public.audio_rooms r
  set empty_since = coalesce(r.empty_since, now())
  where r.status = 'live'
    and coalesce(r.is_permanent, false) = false
    and r.empty_since is null
    and not exists (
      select 1 from public.audio_room_participants arp
      where arp.room_id = r.id and arp.is_connected = true
    );

  return jsonb_build_object(
    'ok', true,
    'pruned_room_ids', coalesce(to_jsonb(v_pruned_rooms), '[]'::jsonb)
  );
end;
$$;

-- 9. Server-only auto-end sweep: closes non-permanent rooms empty for 5 straight minutes
create or replace function public.auto_end_empty_audio_rooms_internal(
  p_empty_minutes integer default 5
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_safe_mins integer := greatest(1, least(120, coalesce(p_empty_minutes, 5)));
  v_ended jsonb := '[]'::jsonb;
begin
  if current_setting('handover.room_worker', true) is distinct from '1' then
    raise exception 'ROOM_WORKER_ONLY' using errcode = '42501';
  end if;

  with target_rooms as (
    select r.id
    from public.audio_rooms r
    where r.status = 'live'
      and coalesce(r.is_permanent, false) = false
      and r.empty_since is not null
      and r.empty_since <= now() - make_interval(mins => v_safe_mins)
      and not exists (
        select 1
        from public.audio_room_participants arp
        where arp.room_id = r.id and arp.is_connected = true
      )
    for update of r skip locked
  ),
  closed_rooms as (
    update public.audio_rooms r
    set status = 'ended',
        ended_at = coalesce(r.ended_at, now())
    from target_rooms tr
    where r.id = tr.id
    returning r.id, r.name, r.room_code, r.empty_since, r.ended_at
  ),
  cleanup_participants as (
    update public.audio_room_participants arp
    set is_connected = false,
        is_muted = true,
        is_speaking = false,
        left_at = coalesce(arp.left_at, now())
    from closed_rooms cr
    where arp.room_id = cr.id and arp.is_connected = true
  ),
  cleanup_join_reqs as (
    update public.audio_room_join_requests jr
    set status = 'cancelled', resolved_at = coalesce(jr.resolved_at, now())
    from closed_rooms cr
    where jr.room_id = cr.id and jr.status = 'pending'
  ),
  cleanup_speaker_reqs as (
    update public.audio_room_speaker_requests sr
    set status = 'cancelled', resolved_at = coalesce(sr.resolved_at, now())
    from closed_rooms cr
    where sr.room_id = cr.id and sr.status = 'pending'
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', cr.id,
        'name', cr.name,
        'room_code', cr.room_code,
        'empty_since', cr.empty_since,
        'ended_at', cr.ended_at
      )
    ),
    '[]'::jsonb
  )
  into v_ended
  from closed_rooms cr;

  return v_ended;
end;
$$;

revoke all on function public.sync_room_ws_presence_internal(jsonb, boolean, integer) from public, anon, authenticated;
revoke all on function public.auto_end_empty_audio_rooms_internal(integer) from public, anon, authenticated;
