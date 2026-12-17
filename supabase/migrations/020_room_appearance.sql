-- Migration 020: Room Background (9:16 HD / custom) and Solid Original Themes
-- Strictly enforces host/admin role check on updates and includes appearance in room snapshots.

alter table public.audio_rooms
  add column if not exists theme text not null default 'obsidian-ink',
  add column if not exists background_url text not null default '';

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

create or replace function public.update_audio_room_appearance(
  p_session_token text,
  p_room_id uuid,
  p_theme text default null,
  p_background_url text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_room public.audio_rooms%rowtype;
  v_part_role text;
  v_next_theme text;
  v_next_bg text;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found then
    raise exception 'ROOM_NOT_FOUND';
  end if;
  if v_room.status <> 'live' then
    raise exception 'ROOM_CLOSED';
  end if;

  select role into v_part_role
  from public.audio_room_participants
  where room_id = p_room_id and user_id = v_user_id and is_connected = true;

  if v_room.host_id <> v_user_id and coalesce(v_part_role, '') not in ('host', 'admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  v_next_theme := coalesce(nullif(v_room.theme, ''), 'obsidian-ink');
  if p_theme is not null then
    v_next_theme := lower(trim(p_theme));
    if v_next_theme = '' or v_next_theme !~ '^[a-z0-9-]{1,40}$' then
      v_next_theme := 'obsidian-ink';
    end if;
  end if;

  v_next_bg := coalesce(v_room.background_url, '');
  if p_background_url is not null then
    v_next_bg := trim(p_background_url);
    if v_next_bg <> '' then
      if length(v_next_bg) > 1200 or not (
        v_next_bg like '/room-backgrounds/%'
        or v_next_bg like '/media/%'
        or v_next_bg ~ '^https?://'
      ) then
        raise exception 'INVALID_BACKGROUND_URL';
      end if;
    end if;
  end if;

  update public.audio_rooms
  set theme = v_next_theme,
      background_url = v_next_bg
  where id = p_room_id;

  return jsonb_build_object(
    'ok', true,
    'room_id', p_room_id,
    'theme', v_next_theme,
    'background_url', v_next_bg
  );
end;
$$;

grant execute on function public.update_audio_room_appearance(text, uuid, text, text) to anon, authenticated;
