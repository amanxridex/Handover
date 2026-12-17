-- 037_room_stage_seats.sql
-- Fixed 10-seat (5x2) Live Room Stage with per-seat lock state (all 10 seats locked by default)

alter table public.audio_rooms
  add column if not exists locked_seats integer[] not null default array[0,1,2,3,4,5,6,7,8,9];

alter table public.audio_room_participants
  add column if not exists seat_index integer;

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

create or replace function public.toggle_audio_room_seat_lock(
  p_session_token text,
  p_room_id uuid,
  p_seat_index integer,
  p_locked boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_room public.audio_rooms%rowtype;
  v_my_role text;
  v_next_locks integer[];
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  if p_seat_index is null or p_seat_index < 0 or p_seat_index > 9 then
    raise exception 'INVALID_SEAT_INDEX';
  end if;

  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found then
    raise exception 'ROOM_NOT_FOUND';
  end if;

  select role into v_my_role
  from public.audio_room_participants
  where room_id = p_room_id and user_id = v_user_id and is_connected = true;

  if v_room.host_id <> v_user_id and coalesce(v_my_role, '') not in ('host', 'admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if p_locked then
    select coalesce(array_agg(distinct s order by s), array[]::integer[])
    into v_next_locks
    from unnest(coalesce(v_room.locked_seats, array[0,1,2,3,4,5,6,7,8,9]) || array[p_seat_index]) as s
    where s between 0 and 9;
  else
    select coalesce(array_agg(distinct s order by s), array[]::integer[])
    into v_next_locks
    from unnest(coalesce(v_room.locked_seats, array[0,1,2,3,4,5,6,7,8,9])) as s
    where s between 0 and 9 and s <> p_seat_index;
  end if;

  update public.audio_rooms
  set locked_seats = v_next_locks
  where id = p_room_id;

  return jsonb_build_object(
    'ok', true,
    'seat_index', p_seat_index,
    'locked', p_locked,
    'locked_seats', v_next_locks
  );
end;
$$;

grant execute on function public.toggle_audio_room_seat_lock(text, uuid, integer, boolean) to anon, authenticated;

create or replace function public.take_audio_room_seat(
  p_session_token text,
  p_room_id uuid,
  p_seat_index integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_room public.audio_rooms%rowtype;
  v_my_part public.audio_room_participants%rowtype;
  v_is_mod boolean;
  v_is_locked boolean;
  v_taken boolean;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  if p_seat_index is null or p_seat_index < 0 or p_seat_index > 9 then
    raise exception 'INVALID_SEAT_INDEX';
  end if;

  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found then
    raise exception 'ROOM_NOT_FOUND';
  end if;

  select * into v_my_part
  from public.audio_room_participants
  where room_id = p_room_id and user_id = v_user_id and is_connected = true;

  if not found then
    raise exception 'NOT_IN_ROOM';
  end if;

  v_is_mod := (v_room.host_id = v_user_id) or (v_my_part.role in ('host', 'admin'));
  v_is_locked := p_seat_index = any(coalesce(v_room.locked_seats, array[0,1,2,3,4,5,6,7,8,9]));

  if v_is_locked and not v_is_mod then
    raise exception 'SEAT_LOCKED';
  end if;

  select exists(
    select 1
    from public.audio_room_participants
    where room_id = p_room_id
      and is_connected = true
      and seat_index = p_seat_index
      and user_id <> v_user_id
  ) into v_taken;

  if v_taken then
    raise exception 'SEAT_OCCUPIED';
  end if;

  update public.audio_room_participants
  set
    seat_index = p_seat_index,
    role = case when role = 'listener' then 'speaker' else role end
  where id = v_my_part.id;

  return jsonb_build_object(
    'ok', true,
    'seat_index', p_seat_index,
    'room_state', public.get_audio_room_state_internal(p_room_id, v_user_id)
  );
end;
$$;

grant execute on function public.take_audio_room_seat(text, uuid, integer) to anon, authenticated;
