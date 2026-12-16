-- Migration 018: Clean up disconnected zombie live rooms, exclude 0-participant rooms
-- from list_public_audio_rooms_fast(), and automatically close empty rooms left behind
-- when a host creates a fresh room.

-- 1. End any currently live rooms that have zero connected participants (older than 15s)
update public.audio_rooms r
set status = 'ended',
    ended_at = coalesce(r.ended_at, now())
where r.status = 'live'
  and r.created_at < now() - interval '15 seconds'
  and not exists (
    select 1
    from public.audio_room_participants arp
    where arp.room_id = r.id
      and arp.is_connected = true
  );

-- 2. Cancel stale pending requests belonging to ended rooms
update public.audio_room_join_requests jr
set status = 'cancelled',
    resolved_at = coalesce(jr.resolved_at, now())
from public.audio_rooms r
where jr.room_id = r.id
  and r.status = 'ended'
  and jr.status = 'pending';

update public.audio_room_speaker_requests sr
set status = 'cancelled',
    resolved_at = coalesce(sr.resolved_at, now())
from public.audio_rooms r
where sr.room_id = r.id
  and r.status = 'ended'
  and sr.status = 'pending';

-- 3. Update create_audio_room so stale solo/empty live rooms for this creator are closed cleanly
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

  -- Disconnect user from any previous rooms where no other participants are connected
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

  -- End any live rooms that now have zero connected participants
  update public.audio_rooms r
  set status = 'ended',
      ended_at = coalesce(r.ended_at, now())
  where r.status = 'live'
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
    'created_at', v_room.created_at,
    'room_state', public.get_audio_room_state_internal(v_room.id, v_user_id)
  );
end;
$$;

-- 4. Update list_public_audio_rooms_fast() so zombie rooms with 0 connected participants never appear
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
      and exists (
        select 1
        from public.audio_room_participants arp
        where arp.room_id = r.id and arp.is_connected = true
      )
    order by r.created_at desc
    limit 30
  ) as row_obj;
$$;
