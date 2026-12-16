-- Migration 016: Clubhouse-Speed Real-Time Audio Rooms & Single-Roundtrip RPCs

create index if not exists idx_audio_room_speaker_reqs_room_user
  on public.audio_room_speaker_requests (room_id, user_id, created_at desc);

create index if not exists idx_audio_room_speaker_reqs_pending_exp
  on public.audio_room_speaker_requests (room_id, expires_at)
  where status = 'pending';

create index if not exists idx_audio_room_participants_user_connected
  on public.audio_room_participants (user_id)
  where is_connected = true;

-- Shared single-query builder for full live room snapshot (reused by join/create/get)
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
      'created_at', v_room.created_at
    ),
    'my_role', v_my_part.role,
    'my_muted', coalesce(v_my_part.is_muted, true),
    'participants', v_participants,
    'join_requests', v_join_reqs,
    'speaker_requests', v_speaker_reqs,
    'my_speaker_request', v_my_speaker_req
  );
end;
$$;

create or replace function public.get_audio_room_state(p_session_token text, p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  return public.get_audio_room_state_internal(p_room_id, v_user_id);
end;
$$;

-- Return full initial room_state inside create_audio_room so room opens in 1 roundtrip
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

  v_code := public.generate_unique_audio_room_code();

  insert into public.audio_rooms (room_code, name, visibility, host_id, status)
  values (v_code, v_clean_name, v_vis, v_user_id, 'live')
  returning * into v_room;

  insert into public.audio_room_participants (room_id, user_id, role, is_muted, is_speaking, is_connected)
  values (v_room.id, v_user_id, 'host', true, false, true);

  return jsonb_build_object(
    'id', v_room.id,
    'room_code', v_room.room_code,
    'name', v_room.name,
    'visibility', v_room.visibility,
    'host_id', v_room.host_id,
    'status', v_room.status,
    'created_at', v_room.created_at,
    'room_state', public.get_audio_room_state_internal(v_room.id, v_user_id)
  );
end;
$$;

-- Return full initial room_state inside join_audio_room so join opens in 1 roundtrip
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
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found or v_room.status <> 'live' then
    raise exception 'ROOM_CLOSED';
  end if;

  select * into v_existing
  from public.audio_room_participants
  where room_id = p_room_id and user_id = v_user_id;

  if v_room.visibility = 'private' and v_room.host_id <> v_user_id then
    select exists (
      select 1 from public.audio_room_join_requests
      where room_id = p_room_id and user_id = v_user_id and status = 'accepted'
    ) into v_accepted;
    if not v_accepted and not found then
      raise exception 'PRIVATE_APPROVAL_REQUIRED';
    end if;
    if not v_accepted and v_existing.id is null then
      raise exception 'PRIVATE_APPROVAL_REQUIRED';
    end if;
  end if;

  if v_room.host_id = v_user_id then
    v_role := 'host';
  elsif v_existing.id is not null and v_existing.role in ('admin', 'speaker') and v_existing.is_connected then
    v_role := v_existing.role;
  else
    v_role := 'listener';
  end if;

  insert into public.audio_room_participants (room_id, user_id, role, is_muted, is_speaking, is_connected, joined_at, left_at)
  values (p_room_id, v_user_id, v_role, true, false, true, now(), null)
  on conflict (room_id, user_id) do update
  set role = case
        when v_room.host_id = v_user_id then 'host'
        when audio_room_participants.is_connected and audio_room_participants.role in ('admin', 'speaker') then audio_room_participants.role
        else 'listener'
      end,
      is_muted = true,
      is_speaking = false,
      is_connected = true,
      left_at = null;

  return jsonb_build_object(
    'ok', true,
    'room_id', p_room_id,
    'role', v_role,
    'room_state', public.get_audio_room_state_internal(p_room_id, v_user_id)
  );
end;
$$;

-- Add promote_speaker action so moderators can invite any listener to the Stage in 1 tap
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
  v_actor_role text;
  v_target_role text;
  v_act text;
begin
  v_actor_id := public.verify_session_token(p_session_token);
  if v_actor_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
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

  elsif v_act = 'grant_admin' then
    if v_actor_role <> 'host' then
      raise exception 'HOST_ONLY' using errcode = '42501';
    end if;
    update public.audio_room_participants
    set role = 'admin', is_muted = true
    where room_id = p_room_id and user_id = p_target_user_id;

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

-- Single-query Clubhouse room cards with speakers_preview & compact avatars
create or replace function public.list_public_audio_rooms_fast()
returns jsonb
language sql
security definer
set search_path = public, extensions
as $$
  select coalesce(jsonb_agg(row_obj order by created_at desc), '[]'::jsonb)
  from (
    select
      r.id,
      r.room_code,
      r.name,
      r.visibility,
      r.host_id,
      r.status,
      r.created_at,
      p.full_name as host_name,
      p.username as host_username,
      public.compact_media_ref(p.avatar_url, p.id, 'avatar') as host_avatar,
      coalesce((
        select count(*)::integer
        from public.audio_room_participants arp
        where arp.room_id = r.id and arp.is_connected = true
      ), 1) as participant_count,
      coalesce((
        select count(*)::integer
        from public.audio_room_participants arp
        where arp.room_id = r.id and arp.is_connected = true and arp.role in ('host', 'admin', 'speaker')
      ), 1) as speakers_count,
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
    order by r.created_at desc
    limit 30
  ) as row_obj;
$$;

create or replace function public.list_public_audio_rooms(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  return public.list_public_audio_rooms_fast();
end;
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

  select coalesce(jsonb_agg(row_obj order by created_at desc), '[]'::jsonb)
  into v_rows
  from (
    select
      r.id,
      r.room_code,
      r.name,
      r.visibility,
      r.host_id,
      r.status,
      r.created_at,
      p.full_name as host_name,
      p.username as host_username,
      public.compact_media_ref(p.avatar_url, p.id, 'avatar') as host_avatar,
      coalesce((
        select count(*)::integer
        from public.audio_room_participants arp
        where arp.room_id = r.id and arp.is_connected = true
      ), 1) as participant_count,
      coalesce((
        select count(*)::integer
        from public.audio_room_participants arp
        where arp.room_id = r.id and arp.is_connected = true and arp.role in ('host', 'admin', 'speaker')
      ), 1) as speakers_count
    from public.audio_rooms r
    join public.profiles p on p.id = r.host_id
    where r.status = 'live'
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
