-- Migration 021: Permanent "Official Support Room" with immutable Host (@rajp),
-- unlimited Admins, Host main power, zero end-room option, and pinned #1 lobby order.

alter table public.audio_rooms
  add column if not exists is_permanent boolean not null default false;

create unique index if not exists idx_audio_rooms_single_permanent
  on public.audio_rooms (is_permanent)
  where is_permanent = true;

-- Seed or repair the permanent "Official Support Room" owned by @rajp
do $$
declare
  v_rajp_id uuid;
  v_perm_id uuid;
  v_code char(8);
begin
  select id into v_rajp_id
  from public.profiles
  where lower(username) = 'rajp'
  order by created_at asc
  limit 1;

  if v_rajp_id is null then
    raise exception 'RAJP_PROFILE_NOT_FOUND';
  end if;

  select id into v_perm_id
  from public.audio_rooms
  where is_permanent = true
  limit 1;

  if v_perm_id is null then
    v_code := public.generate_unique_audio_room_code();
    insert into public.audio_rooms (
      room_code, name, visibility, host_id, status, is_permanent, theme, background_url, ended_at
    )
    values (
      v_code, 'Official Support Room', 'public', v_rajp_id, 'live', true, 'obsidian-ink', '', null
    )
    returning id into v_perm_id;
  else
    update public.audio_rooms
    set name = 'Official Support Room',
        visibility = 'public',
        host_id = v_rajp_id,
        status = 'live',
        is_permanent = true,
        ended_at = null
    where id = v_perm_id;
  end if;
end $$;

-- 1. Include is_permanent inside room snapshot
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
      'is_permanent', coalesce(v_room.is_permanent, false),
      'created_at', v_room.created_at,
      'theme', coalesce(nullif(v_room.theme, ''), 'obsidian-ink'),
      'background_url', coalesce(v_room.background_url, '')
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

-- 2. Never auto-close permanent room inside create_audio_room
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
  set status = 'ended',
      ended_at = coalesce(r.ended_at, now())
  where r.status = 'live'
    and coalesce(r.is_permanent, false) = false
    and r.host_id = v_user_id
    and not exists (
      select 1
      from public.audio_room_participants arp
      where arp.room_id = r.id
        and arp.is_connected = true
    );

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
    'is_permanent', false,
    'created_at', v_room.created_at,
    'room_state', public.get_audio_room_state_internal(v_room.id, v_user_id)
  );
end;
$$;

-- 3. Immutable host (@rajp) & persistent admins on join_audio_room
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
      set status = 'live', ended_at = null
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
    if not v_accepted and not found then
      raise exception 'PRIVATE_APPROVAL_REQUIRED';
    end if;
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

  insert into public.audio_room_participants (room_id, user_id, role, is_muted, is_speaking, is_connected, joined_at, left_at)
  values (p_room_id, v_user_id, v_role, true, false, true, now(), null)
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
      left_at = null;

  return jsonb_build_object(
    'ok', true,
    'room_id', p_room_id,
    'role', v_role,
    'room_state', public.get_audio_room_state_internal(p_room_id, v_user_id)
  );
end;
$$;

-- 4. Never allow host transfer inside permanent room; host keeps supreme authority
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

-- 5. Never close permanent room when empty inside leave_audio_room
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
    set status = 'ended', ended_at = coalesce(ended_at, now())
    where id = p_room_id
      and status = 'live'
      and coalesce(is_permanent, false) = false;

    update public.audio_room_join_requests jr
    set status = 'cancelled', resolved_at = now()
    from public.audio_rooms r
    where jr.room_id = p_room_id
      and jr.room_id = r.id
      and coalesce(r.is_permanent, false) = false
      and jr.status = 'pending';
  end if;

  return jsonb_build_object('ok', true, 'remaining', v_remaining);
end;
$$;

-- 6. Block ending a permanent room even by Host
create or replace function public.end_audio_room(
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
  v_room public.audio_rooms%rowtype;
  v_part record;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found then
    raise exception 'ROOM_NOT_FOUND';
  end if;

  if coalesce(v_room.is_permanent, false) then
    raise exception 'PERMANENT_ROOM_CANNOT_END' using errcode = '42501';
  end if;

  if v_room.host_id <> v_user_id then
    raise exception 'HOST_ONLY' using errcode = '42501';
  end if;

  update public.audio_rooms
  set status = 'ended', ended_at = now()
  where id = p_room_id;

  for v_part in
    select user_id from public.audio_room_participants
    where room_id = p_room_id and is_connected = true and user_id <> v_user_id
  loop
    insert into public.audio_room_notifications (recipient_id, actor_id, room_id, type, message)
    values (v_part.user_id, v_user_id, p_room_id, 'room_ended', format('"%s" has ended.', v_room.name));
  end loop;

  update public.audio_room_participants
  set is_connected = false, is_muted = true, is_speaking = false, left_at = now()
  where room_id = p_room_id and is_connected = true;

  update public.audio_room_speaker_requests
  set status = 'cancelled', resolved_at = now()
  where room_id = p_room_id and status = 'pending';

  update public.audio_room_join_requests
  set status = 'cancelled', resolved_at = now()
  where room_id = p_room_id and status = 'pending';

  return jsonb_build_object('ok', true);
end;
$$;

-- 7. Pin Official Support Room ALWAYS on top in list_public_audio_rooms_fast() & search_audio_rooms()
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
        or exists (
          select 1
          from public.audio_room_participants arp
          where arp.room_id = r.id and arp.is_connected = true
        )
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

-- 8. Allow @rajp to accept/start 1:1 calls cleanly without forcing Transfer/End on permanent room
create or replace function public.accept_voice_call(
  p_session_token text,
  p_call_id uuid,
  p_device_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_call public.call_sessions%rowtype;
  v_receiver_role text;
  v_live_room_id uuid;
  v_other_count integer := 0;
  v_clean_dev text := nullif(btrim(coalesce(p_device_id, '')), '');
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  perform public.expire_overdue_voice_calls_internal();

  select * into v_call from public.call_sessions where id = p_call_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'CALL_NOT_FOUND');
  end if;

  if v_call.receiver_id <> v_user_id then
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;

  if v_call.state in ('ACCEPTED', 'CONNECTING', 'ACTIVE', 'RECONNECTING') then
    if v_call.accepted_device_id is null or v_clean_dev is null or v_call.accepted_device_id = v_clean_dev then
      return jsonb_build_object('ok', true, 'idempotent', true, 'call', public.format_call_session_json(v_call, v_user_id));
    end if;
    return jsonb_build_object('ok', false, 'already_accepted', true, 'error', 'ALREADY_ACCEPTED_ON_DEVICE', 'state', v_call.state);
  end if;

  if v_call.state not in ('INITIATED', 'RINGING') then
    return jsonb_build_object('ok', false, 'error', 'CALL_ALREADY_RESOLVED', 'state', v_call.state);
  end if;

  if v_call.expires_at <= now() then
    update public.call_sessions
    set state = 'MISSED', state_version = state_version + 1, ended_at = now(), end_reason = 'no_answer'
    where id = p_call_id
    returning * into v_call;
    perform public.finalize_call_history_internal(v_call);
    return jsonb_build_object('ok', false, 'error', 'CALL_EXPIRED', 'state', 'MISSED');
  end if;

  if exists (
    select 1 from public.call_sessions
    where id <> p_call_id
      and state in ('ACCEPTED', 'CONNECTING', 'ACTIVE', 'RECONNECTING')
      and (caller_id = v_user_id or receiver_id = v_user_id)
  ) then
    return jsonb_build_object('ok', false, 'error', 'USER_BUSY');
  end if;

  select arp.room_id, arp.role into v_live_room_id, v_receiver_role
  from public.audio_room_participants arp
  join public.audio_rooms ar
    on ar.id = arp.room_id
   and ar.status = 'live'
   and coalesce(ar.is_permanent, false) = false
  where arp.user_id = v_user_id and arp.is_connected = true
  limit 1;

  if v_receiver_role = 'host' and v_live_room_id is not null then
    select count(*)::integer into v_other_count
    from public.audio_room_participants
    where room_id = v_live_room_id
      and is_connected = true
      and user_id not in (v_call.caller_id, v_user_id);
    if v_other_count > 0 then
      return jsonb_build_object('ok', false, 'error', 'HOST_TRANSFER_REQUIRED');
    end if;
  end if;

  update public.call_sessions
  set state = 'ACCEPTED',
      state_version = state_version + 1,
      accepted_at = now(),
      accepted_device_id = coalesce(v_clean_dev, accepted_device_id),
      last_heartbeat_at = now()
  where id = p_call_id
  returning * into v_call;

  update public.audio_room_participants
  set is_connected = false,
      is_muted = true,
      is_speaking = false,
      left_at = now(),
      role = case when role = 'speaker' then 'listener' else role end
  where is_connected = true
    and user_id in (v_call.caller_id, v_user_id);

  insert into public.call_events (call_id, event_type, event_version, actor_id, metadata)
  values (v_call.id, 'call.accepted', v_call.state_version, v_user_id, jsonb_build_object('device_id', p_device_id));

  insert into public.event_outbox (topic, event_type, payload)
  values
    (
      'call_user:' || v_call.caller_id::text,
      'call.accepted',
      jsonb_build_object('call', public.format_call_session_json(v_call, v_call.caller_id), 'state_version', v_call.state_version)
    ),
    (
      'call_user:' || v_call.receiver_id::text,
      'call.notification.dismiss',
      jsonb_build_object('call_id', v_call.id, 'reason', 'accepted', 'accepted_device_id', p_device_id, 'state_version', v_call.state_version)
    );

  return jsonb_build_object('ok', true, 'call', public.format_call_session_json(v_call, v_user_id));
end;
$$;

create or replace function public.request_private_call(
  p_session_token text,
  p_receiver_id uuid,
  p_origin_room_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_sender_id uuid;
  v_sender public.profiles%rowtype;
  v_rl public.private_call_rate_limits%rowtype;
  v_sender_role text;
  v_is_perm boolean := false;
  v_other_count integer;
  v_req public.private_call_requests%rowtype;
begin
  v_sender_id := public.verify_session_token(p_session_token);
  if v_sender_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  if v_sender_id = p_receiver_id then
    raise exception 'CANNOT_CALL_SELF';
  end if;

  perform public.expire_overdue_private_call_requests_internal();

  insert into public.private_call_rate_limits (user_id, window_start, request_count)
  values (v_sender_id, now(), 1)
  on conflict (user_id) do update
  set
    window_start = case
      when private_call_rate_limits.window_start < now() - interval '60 seconds' then now()
      else private_call_rate_limits.window_start
    end,
    request_count = case
      when private_call_rate_limits.window_start < now() - interval '60 seconds' then 1
      else private_call_rate_limits.request_count + 1
    end
  returning * into v_rl;

  if v_rl.request_count > 12 then
    raise exception 'RATE_LIMITED';
  end if;

  select role into v_sender_role
  from public.audio_room_participants
  where room_id = p_origin_room_id and user_id = v_sender_id and is_connected = true;

  if v_sender_role is null then
    raise exception 'NOT_IN_ROOM';
  end if;

  if not exists (
    select 1 from public.audio_room_participants
    where room_id = p_origin_room_id and user_id = p_receiver_id and is_connected = true
  ) then
    raise exception 'USER_NOT_IN_ROOM';
  end if;

  select coalesce(is_permanent, false) into v_is_perm
  from public.audio_rooms
  where id = p_origin_room_id;

  if v_sender_role = 'host' and not coalesce(v_is_perm, false) then
    select count(*)::integer into v_other_count
    from public.audio_room_participants
    where room_id = p_origin_room_id and is_connected = true and user_id not in (v_sender_id, p_receiver_id);
    if v_other_count > 0 then
      raise exception 'HOST_TRANSFER_REQUIRED';
    end if;
  end if;

  if public.is_user_busy_for_call(v_sender_id) then
    raise exception 'CALLER_BUSY';
  end if;

  if public.is_user_busy_for_call(p_receiver_id) then
    raise exception 'USER_BUSY';
  end if;

  select * into v_sender from public.profiles where id = v_sender_id;

  insert into public.private_call_requests (sender_id, receiver_id, origin_room_id, status, expires_at)
  values (v_sender_id, p_receiver_id, p_origin_room_id, 'pending', now() + interval '30 seconds')
  returning * into v_req;

  insert into public.audio_room_notifications (recipient_id, actor_id, room_id, type, message, payload)
  values (
    p_receiver_id,
    v_sender_id,
    p_origin_room_id,
    'private_call_request',
    'Wants to start a private voice call with you.',
    jsonb_build_object(
      'request_id', v_req.id,
      'expires_at', v_req.expires_at,
      'sender_name', v_sender.full_name,
      'sender_username', v_sender.username,
      'sender_avatar', v_sender.avatar_url
    )
  );

  return jsonb_build_object(
    'id', v_req.id,
    'status', v_req.status,
    'expires_at', v_req.expires_at,
    'remaining_ms', 30000
  );
end;
$$;

create or replace function public.respond_private_call_request(
  p_session_token text,
  p_request_id uuid,
  p_decision text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_receiver_id uuid;
  v_req public.private_call_requests%rowtype;
  v_dec text;
  v_receiver_role text;
  v_is_perm boolean := false;
  v_other_count integer;
  v_media_id text;
  v_tok_caller text;
  v_tok_receiver text;
  v_session public.private_call_sessions%rowtype;
begin
  v_receiver_id := public.verify_session_token(p_session_token);
  if v_receiver_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  v_dec := lower(trim(coalesce(p_decision, '')));
  if v_dec not in ('accepted', 'declined') then
    raise exception 'INVALID_DECISION';
  end if;

  select * into v_req from public.private_call_requests where id = p_request_id for update;
  if not found then
    raise exception 'REQUEST_NOT_FOUND';
  end if;

  if v_req.receiver_id <> v_receiver_id then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if v_req.status <> 'pending' then
    return jsonb_build_object('ok', false, 'already_resolved', true, 'status', v_req.status);
  end if;

  if v_req.expires_at <= now() then
    update public.private_call_requests
    set status = 'expired', resolved_at = now()
    where id = p_request_id;

    insert into public.audio_room_notifications (recipient_id, actor_id, room_id, type, message)
    values (v_req.sender_id, v_receiver_id, v_req.origin_room_id, 'private_call_expired', 'No answer.');

    return jsonb_build_object('ok', false, 'expired', true, 'status', 'expired');
  end if;

  if v_dec = 'declined' then
    update public.private_call_requests
    set status = 'declined', resolved_at = now()
    where id = p_request_id;

    insert into public.audio_room_notifications (recipient_id, actor_id, room_id, type, message)
    values (v_req.sender_id, v_receiver_id, v_req.origin_room_id, 'private_call_declined', 'Your call request was declined.');

    return jsonb_build_object('ok', true, 'status', 'declined', 'sender_id', v_req.sender_id);
  end if;

  if exists (
    select 1 from public.private_call_sessions
    where status in ('connecting', 'active', 'reconnecting')
      and (caller_id in (v_req.sender_id, v_receiver_id) or receiver_id in (v_req.sender_id, v_receiver_id))
  ) then
    raise exception 'USER_BUSY';
  end if;

  if v_req.origin_room_id is not null then
    select role into v_receiver_role
    from public.audio_room_participants
    where room_id = v_req.origin_room_id and user_id = v_receiver_id and is_connected = true;

    select coalesce(is_permanent, false) into v_is_perm
    from public.audio_rooms
    where id = v_req.origin_room_id;

    if v_receiver_role = 'host' and not coalesce(v_is_perm, false) then
      select count(*)::integer into v_other_count
      from public.audio_room_participants
      where room_id = v_req.origin_room_id and is_connected = true and user_id not in (v_req.sender_id, v_receiver_id);
      if v_other_count > 0 then
        raise exception 'HOST_TRANSFER_REQUIRED';
      end if;
    end if;
  end if;

  update public.private_call_requests
  set status = 'accepted', resolved_at = now()
  where id = p_request_id;

  v_media_id := encode(gen_random_bytes(16), 'hex');
  v_tok_caller := encode(gen_random_bytes(16), 'hex');
  v_tok_receiver := encode(gen_random_bytes(16), 'hex');

  insert into public.private_call_sessions (
    caller_id, receiver_id, origin_room_id, media_session_id,
    media_token_caller, media_token_receiver, status
  )
  values (
    v_req.sender_id, v_receiver_id, v_req.origin_room_id, v_media_id,
    v_tok_caller, v_tok_receiver, 'connecting'
  )
  returning * into v_session;

  if v_req.origin_room_id is not null then
    update public.audio_room_participants
    set is_connected = false,
        is_muted = true,
        is_speaking = false,
        left_at = now(),
        role = case when role = 'speaker' then 'listener' else role end
    where room_id = v_req.origin_room_id
      and user_id in (v_req.sender_id, v_receiver_id);

    update public.audio_room_speaker_requests
    set status = 'cancelled', resolved_at = now()
    where room_id = v_req.origin_room_id
      and user_id in (v_req.sender_id, v_receiver_id)
      and status = 'pending';
  end if;

  return jsonb_build_object(
    'ok', true,
    'status', 'accepted',
    'session_id', v_session.id,
    'media_session_id', v_session.media_session_id,
    'media_token', v_tok_receiver,
    'caller_id', v_session.caller_id,
    'receiver_id', v_session.receiver_id,
    'origin_room_id', v_session.origin_room_id
  );
end;
$$;

create or replace function public.initiate_voice_call(
  p_session_token text,
  p_receiver_id uuid,
  p_origin_type text default 'CHAT',
  p_origin_room_id uuid default null,
  p_ring_timeout_seconds integer default 30,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_caller_id uuid;
  v_origin text := upper(btrim(coalesce(p_origin_type, 'CHAT')));
  v_timeout integer := greatest(15, least(60, coalesce(p_ring_timeout_seconds, 30)));
  v_idem text := nullif(left(btrim(coalesce(p_idempotency_key, '')), 128), '');
  v_rl public.private_call_rate_limits%rowtype;
  v_receiver_prof public.profiles%rowtype;
  v_receiver_settings public.user_settings%rowtype;
  v_sender_role text;
  v_is_perm boolean := false;
  v_other_count integer := 0;
  v_conv_id text;
  v_call public.call_sessions%rowtype;
  v_busy_call public.call_sessions%rowtype;
begin
  v_caller_id := public.verify_session_token(p_session_token);
  if v_caller_id is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  if p_receiver_id is null or p_receiver_id = v_caller_id then
    return jsonb_build_object('ok', false, 'error', 'CANNOT_CALL_SELF');
  end if;

  if v_origin not in ('CHAT', 'AUDIO_ROOM') then
    return jsonb_build_object('ok', false, 'error', 'INVALID_ORIGIN');
  end if;

  perform public.expire_overdue_voice_calls_internal();
  perform public.expire_overdue_private_call_requests_internal();

  if v_idem is not null then
    select * into v_call
    from public.call_sessions
    where caller_id = v_caller_id and idempotency_key = v_idem
    limit 1;
    if found then
      return jsonb_build_object('ok', true, 'idempotent', true, 'call', public.format_call_session_json(v_call, v_caller_id));
    end if;
  end if;

  insert into public.private_call_rate_limits (user_id, window_start, request_count)
  values (v_caller_id, now(), 1)
  on conflict (user_id) do update
  set
    window_start = case
      when private_call_rate_limits.window_start < now() - interval '60 seconds' then now()
      else private_call_rate_limits.window_start
    end,
    request_count = case
      when private_call_rate_limits.window_start < now() - interval '60 seconds' then 1
      else private_call_rate_limits.request_count + 1
    end
  returning * into v_rl;

  if v_rl.request_count > 12 then
    return jsonb_build_object('ok', false, 'error', 'RATE_LIMITED');
  end if;

  select * into v_receiver_prof from public.profiles where id = p_receiver_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'RECEIVER_NOT_FOUND');
  end if;

  if public.is_either_user_blocked(v_caller_id, p_receiver_id) then
    return jsonb_build_object('ok', false, 'error', 'USER_BLOCKED');
  end if;

  select * into v_receiver_settings from public.user_settings where profile_id = p_receiver_id;
  if found then
    if v_receiver_settings.allow_voice_calls = false or v_receiver_settings.who_can_call = 'nobody' then
      return jsonb_build_object('ok', false, 'error', 'CALLS_DISABLED_BY_USER');
    end if;
    if v_receiver_settings.who_can_call = 'following' then
      if not exists (
        select 1 from public.follows where follower_id = p_receiver_id and following_id = v_caller_id
      ) then
        return jsonb_build_object('ok', false, 'error', 'CALL_RESTRICTED_TO_FOLLOWING');
      end if;
    end if;
  end if;

  if v_origin = 'AUDIO_ROOM' then
    if p_origin_room_id is null then
      return jsonb_build_object('ok', false, 'error', 'ROOM_REQUIRED');
    end if;
    select role into v_sender_role
    from public.audio_room_participants
    where room_id = p_origin_room_id and user_id = v_caller_id and is_connected = true;

    if v_sender_role is null then
      return jsonb_build_object('ok', false, 'error', 'NOT_IN_ROOM');
    end if;

    if not exists (
      select 1 from public.audio_room_participants
      where room_id = p_origin_room_id and user_id = p_receiver_id and is_connected = true
    ) then
      return jsonb_build_object('ok', false, 'error', 'USER_NOT_IN_ROOM');
    end if;

    select coalesce(is_permanent, false) into v_is_perm
    from public.audio_rooms
    where id = p_origin_room_id;

    if v_sender_role = 'host' and not coalesce(v_is_perm, false) then
      select count(*)::integer into v_other_count
      from public.audio_room_participants
      where room_id = p_origin_room_id and is_connected = true and user_id not in (v_caller_id, p_receiver_id);
      if v_other_count > 0 then
        return jsonb_build_object('ok', false, 'error', 'HOST_TRANSFER_REQUIRED');
      end if;
    end if;
  end if;

  v_conv_id := public.canonical_conversation_id(v_caller_id, p_receiver_id);

  if public.is_user_busy_for_call(v_caller_id) then
    return jsonb_build_object('ok', false, 'error', 'CALLER_BUSY');
  end if;

  if public.is_user_busy_for_call(p_receiver_id) then
    insert into public.call_sessions (
      caller_id, receiver_id, conversation_id, origin_room_id, origin_type,
      media_session_id, media_token_caller, media_token_receiver,
      state, state_version, expires_at, ended_at, ended_by, end_reason
    )
    values (
      v_caller_id, p_receiver_id, v_conv_id, p_origin_room_id, v_origin,
      encode(gen_random_bytes(16), 'hex'), encode(gen_random_bytes(16), 'hex'), encode(gen_random_bytes(16), 'hex'),
      'BUSY', 1, now(), now(), p_receiver_id, 'user_busy'
    )
    returning * into v_busy_call;

    insert into public.call_events (call_id, event_type, event_version, actor_id, metadata)
    values (v_busy_call.id, 'call.busy', 1, v_caller_id, jsonb_build_object('reason', 'user_busy'));

    perform public.finalize_call_history_internal(v_busy_call);

    return jsonb_build_object(
      'ok', false,
      'error', 'USER_BUSY',
      'call', public.format_call_session_json(v_busy_call, v_caller_id)
    );
  end if;

  begin
    insert into public.call_sessions (
      caller_id, receiver_id, conversation_id, origin_room_id, origin_type,
      media_session_id, media_token_caller, media_token_receiver,
      state, state_version, expires_at, idempotency_key
    )
    values (
      v_caller_id, p_receiver_id, v_conv_id, p_origin_room_id, v_origin,
      encode(gen_random_bytes(16), 'hex'), encode(gen_random_bytes(16), 'hex'), encode(gen_random_bytes(16), 'hex'),
      'INITIATED', 1, now() + make_interval(secs => v_timeout), v_idem
    )
    returning * into v_call;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'USER_BUSY');
  end;

  insert into public.call_events (call_id, event_type, event_version, actor_id, metadata)
  values (
    v_call.id,
    'call.initiated',
    1,
    v_caller_id,
    jsonb_build_object('origin_type', v_origin, 'origin_room_id', p_origin_room_id)
  );

  insert into public.event_outbox (topic, event_type, payload)
  values (
    'call_user:' || p_receiver_id::text,
    'call.incoming',
    jsonb_build_object('call', public.format_call_session_json(v_call, p_receiver_id), 'state_version', v_call.state_version)
  );

  return jsonb_build_object(
    'ok', true,
    'call', public.format_call_session_json(v_call, v_caller_id)
  );
end;
$$;

