-- 038_persistent_user_rooms.sql
-- Persistent Host Rooms:
-- 1. Rooms belong to their host (room_code preserved across end/reopen)
-- 2. Rooms have bio & avatar_url (profile picture)
-- 3. Host can list saved rooms, reopen an existing room, edit settings (name, bio, avatar_url, visibility), or delete

alter table public.audio_rooms
  add column if not exists bio text not null default '',
  add column if not exists avatar_url text not null default '';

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
      arp.seat_index,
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
      'bio', coalesce(v_room.bio, ''),
      'avatar_url', case
        when coalesce(v_room.avatar_url, '') like 'data:%' then '/api/avatar?id=' || v_room.id::text || '&kind=room'
        else coalesce(v_room.avatar_url, '')
      end,
      'visibility', v_room.visibility,
      'host_id', v_room.host_id,
      'status', v_room.status,
      'is_permanent', coalesce(v_room.is_permanent, false),
      'empty_since', v_room.empty_since,
      'created_at', v_room.created_at,
      'theme', coalesce(nullif(v_room.theme, ''), 'obsidian-ink'),
      'background_url', coalesce(v_room.background_url, ''),
      'locked_seats', coalesce(v_room.locked_seats, array[0,1,2,3,4,5,6,7,8,9])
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

create or replace function public.list_my_audio_rooms(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_rooms jsonb;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'room_code', r.room_code,
        'name', r.name,
        'bio', coalesce(r.bio, ''),
        'avatar_url', case
          when coalesce(r.avatar_url, '') like 'data:%' then '/api/avatar?id=' || r.id::text || '&kind=room'
          else coalesce(r.avatar_url, '')
        end,
        'visibility', r.visibility,
        'status', r.status,
        'is_permanent', coalesce(r.is_permanent, false),
        'theme', coalesce(nullif(r.theme, ''), 'obsidian-ink'),
        'background_url', coalesce(r.background_url, ''),
        'locked_seats', coalesce(r.locked_seats, array[0,1,2,3,4,5,6,7,8,9]),
        'created_at', r.created_at
      )
      order by case when r.status = 'live' then 0 else 1 end, r.created_at desc
    ),
    '[]'::jsonb
  )
  into v_rooms
  from public.audio_rooms r
  where r.host_id = v_user_id
    and r.status in ('live', 'ended');

  return v_rooms;
end;
$$;

grant execute on function public.list_my_audio_rooms(text) to anon, authenticated;

create or replace function public.reopen_audio_room(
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
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found or v_room.status = 'deleted' then
    raise exception 'ROOM_NOT_FOUND';
  end if;

  if v_room.host_id <> v_user_id then
    raise exception 'HOST_ONLY' using errcode = '42501';
  end if;

  update public.audio_rooms
  set
    status = 'live',
    ended_at = null,
    empty_since = null
  where id = p_room_id
  returning * into v_room;

  insert into public.audio_room_participants (
    room_id, user_id, role, is_muted, is_speaking, is_connected, seat_index, joined_at, last_seen_at
  )
  values (
    p_room_id, v_user_id, 'host', true, false, true, 0, now(), now()
  )
  on conflict (room_id, user_id) do update
  set
    role = 'host',
    is_muted = true,
    is_speaking = false,
    is_connected = true,
    seat_index = coalesce(public.audio_room_participants.seat_index, 0),
    last_seen_at = now();

  return jsonb_build_object(
    'ok', true,
    'room_id', v_room.id,
    'room_code', v_room.room_code,
    'room_state', public.get_audio_room_state_internal(v_room.id, v_user_id)
  );
end;
$$;

grant execute on function public.reopen_audio_room(text, uuid) to anon, authenticated;

create or replace function public.update_audio_room_settings(
  p_session_token text,
  p_room_id uuid,
  p_name text default null,
  p_bio text default null,
  p_avatar_url text default null,
  p_visibility text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_room public.audio_rooms%rowtype;
  v_clean_name text;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found or v_room.status = 'deleted' then
    raise exception 'ROOM_NOT_FOUND';
  end if;

  if v_room.host_id <> v_user_id then
    raise exception 'HOST_ONLY' using errcode = '42501';
  end if;

  v_clean_name := case when p_name is not null then nullif(btrim(p_name), '') else null end;

  update public.audio_rooms
  set
    name = coalesce(v_clean_name, name),
    bio = case when p_bio is not null then btrim(p_bio) else bio end,
    avatar_url = case when p_avatar_url is not null then btrim(p_avatar_url) else avatar_url end,
    visibility = case when p_visibility in ('public', 'private') then p_visibility else visibility end
  where id = p_room_id
  returning * into v_room;

  return jsonb_build_object(
    'ok', true,
    'room', jsonb_build_object(
      'id', v_room.id,
      'room_code', v_room.room_code,
      'name', v_room.name,
      'bio', coalesce(v_room.bio, ''),
      'avatar_url', case
        when coalesce(v_room.avatar_url, '') like 'data:%' then '/api/avatar?id=' || v_room.id::text || '&kind=room'
        else coalesce(v_room.avatar_url, '')
      end,
      'visibility', v_room.visibility,
      'status', v_room.status
    )
  );
end;
$$;

grant execute on function public.update_audio_room_settings(text, uuid, text, text, text, text) to anon, authenticated;

create or replace function public.delete_audio_room(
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
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found then
    raise exception 'ROOM_NOT_FOUND';
  end if;

  if v_room.host_id <> v_user_id then
    raise exception 'HOST_ONLY' using errcode = '42501';
  end if;

  if coalesce(v_room.is_permanent, false) then
    raise exception 'CANNOT_DELETE_PERMANENT_ROOM';
  end if;

  update public.audio_room_participants
  set is_connected = false, is_speaking = false
  where room_id = p_room_id;

  update public.audio_rooms
  set status = 'deleted', ended_at = now()
  where id = p_room_id;

  return jsonb_build_object('ok', true, 'room_id', p_room_id);
end;
$$;

grant execute on function public.delete_audio_room(text, uuid) to anon, authenticated;
