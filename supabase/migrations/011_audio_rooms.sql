-- Migration 011: Real-Time Audio Room System (Rooms, Participants, Join Requests, Speaker Requests, Notifications, Moderation & Rate Limiting)

create table if not exists public.audio_rooms (
  id uuid primary key default gen_random_uuid(),
  room_code char(8) not null unique,
  name text not null,
  visibility text not null check (visibility in ('public', 'private')),
  host_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'live' check (status in ('live', 'ended')),
  created_at timestamptz not null default now(),
  ended_at timestamptz
);

create index if not exists idx_audio_rooms_status_vis on public.audio_rooms (status, visibility, created_at desc);
create index if not exists idx_audio_rooms_code on public.audio_rooms (room_code);

create table if not exists public.audio_room_participants (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.audio_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('host', 'admin', 'speaker', 'listener')),
  is_muted boolean not null default true,
  is_speaking boolean not null default false,
  is_connected boolean not null default true,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  unique (room_id, user_id)
);

create index if not exists idx_audio_room_participants_room on public.audio_room_participants (room_id, is_connected);

create table if not exists public.audio_room_join_requests (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.audio_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'denied', 'cancelled')),
  resolved_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create unique index if not exists uq_audio_room_join_pending
  on public.audio_room_join_requests (room_id, user_id)
  where status = 'pending';

create table if not exists public.audio_room_speaker_requests (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.audio_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'denied', 'expired', 'cancelled')),
  expires_at timestamptz not null,
  resolved_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create unique index if not exists uq_audio_room_speaker_pending
  on public.audio_room_speaker_requests (room_id, user_id)
  where status = 'pending';

create table if not exists public.audio_room_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  room_id uuid references public.audio_rooms(id) on delete cascade,
  type text not null,
  message text not null,
  payload jsonb not null default '{}'::jsonb,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_audio_room_notif_recipient
  on public.audio_room_notifications (recipient_id, created_at desc);

create table if not exists public.audio_room_moderation_events (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.audio_rooms(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  target_user_id uuid references public.profiles(id) on delete set null,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.audio_room_search_rate_limits (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  window_start timestamptz not null default now(),
  request_count integer not null default 0
);

alter table public.audio_rooms enable row level security;
alter table public.audio_room_participants enable row level security;
alter table public.audio_room_join_requests enable row level security;
alter table public.audio_room_speaker_requests enable row level security;
alter table public.audio_room_notifications enable row level security;
alter table public.audio_room_moderation_events enable row level security;
alter table public.audio_room_search_rate_limits enable row level security;

-- Helper to generate collision-free 8-digit numeric string
create or replace function public.generate_unique_audio_room_code()
returns char(8)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_code char(8);
  v_tries integer := 0;
begin
  loop
    v_tries := v_tries + 1;
    v_code := lpad(floor(random() * 100000000)::bigint::text, 8, '0');
    exit when not exists (select 1 from public.audio_rooms where room_code = v_code);
    if v_tries > 30 then
      raise exception 'ROOM_CODE_GENERATION_FAILED';
    end if;
  end loop;
  return v_code;
end;
$$;

-- Helper to expire overdue speaker requests on the server
create or replace function public.expire_overdue_speaker_requests_internal(p_room_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_req record;
  v_count integer := 0;
begin
  for v_req in
    update public.audio_room_speaker_requests sr
    set status = 'expired',
        resolved_at = now()
    where sr.status = 'pending'
      and sr.expires_at <= now()
      and (p_room_id is null or sr.room_id = p_room_id)
    returning sr.id, sr.room_id, sr.user_id
  loop
    v_count := v_count + 1;
    insert into public.audio_room_notifications (recipient_id, room_id, type, message, payload)
    values (
      v_req.user_id,
      v_req.room_id,
      'speaker_expired',
      'Your request to speak has expired.',
      jsonb_build_object('request_id', v_req.id)
    );
  end loop;
  return v_count;
end;
$$;

-- 1. Create Audio Room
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
    'created_at', v_room.created_at
  );
end;
$$;

-- 2. List Public Live Rooms
create or replace function public.list_public_audio_rooms(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_rows jsonb;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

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
      p.avatar_url as host_avatar,
      (
        select count(*)::integer
        from public.audio_room_participants arp
        where arp.room_id = r.id and arp.is_connected = true
      ) as participant_count
    from public.audio_rooms r
    join public.profiles p on p.id = r.host_id
    where r.status = 'live'
      and r.visibility = 'public'
  ) as row_obj;

  return v_rows;
end;
$$;

-- 3. Search Rooms with Backend Rate Limiting
create or replace function public.search_audio_rooms(
  p_session_token text,
  p_query text
)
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

  -- Rate limit: max 25 searches per 60s per authenticated user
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
      p.avatar_url as host_avatar,
      (
        select count(*)::integer
        from public.audio_room_participants arp
        where arp.room_id = r.id and arp.is_connected = true
      ) as participant_count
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

-- 4. Join Public Room (or accepted Private Room) as Listener
create or replace function public.join_audio_room(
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

  return jsonb_build_object('ok', true, 'room_id', p_room_id, 'role', v_role);
end;
$$;

-- 5. Request to Join Private Room (No 10s timeout)
create or replace function public.request_private_room_join(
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
  v_prof public.profiles%rowtype;
  v_req public.audio_room_join_requests%rowtype;
  v_mod record;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found or v_room.status <> 'live' then
    raise exception 'ROOM_CLOSED';
  end if;

  select * into v_prof from public.profiles where id = v_user_id;

  select * into v_req
  from public.audio_room_join_requests
  where room_id = p_room_id and user_id = v_user_id and status = 'pending';

  if found then
    return jsonb_build_object('id', v_req.id, 'status', 'pending');
  end if;

  insert into public.audio_room_join_requests (room_id, user_id, status)
  values (p_room_id, v_user_id, 'pending')
  returning * into v_req;

  for v_mod in
    select user_id from public.audio_room_participants
    where room_id = p_room_id and is_connected = true and role in ('host', 'admin')
  loop
    insert into public.audio_room_notifications (recipient_id, actor_id, room_id, type, message, payload)
    values (
      v_mod.user_id,
      v_user_id,
      p_room_id,
      'private_join_request',
      format('@%s wants to join your room.', coalesce(v_prof.username, 'user')),
      jsonb_build_object('request_id', v_req.id, 'username', v_prof.username, 'full_name', v_prof.full_name)
    );
  end loop;

  return jsonb_build_object('id', v_req.id, 'status', v_req.status);
end;
$$;

-- 6. Resolve Private Room Join Request (Transactional single-winner)
create or replace function public.resolve_private_room_join(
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
  v_mod_id uuid;
  v_req public.audio_room_join_requests%rowtype;
  v_mod_role text;
  v_dec text;
begin
  v_mod_id := public.verify_session_token(p_session_token);
  if v_mod_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  v_dec := lower(trim(coalesce(p_decision, '')));
  if v_dec not in ('accepted', 'denied') then
    raise exception 'INVALID_DECISION';
  end if;

  select * into v_req
  from public.audio_room_join_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'REQUEST_NOT_FOUND';
  end if;

  select role into v_mod_role
  from public.audio_room_participants
  where room_id = v_req.room_id and user_id = v_mod_id and is_connected = true;

  if v_mod_role not in ('host', 'admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if v_req.status <> 'pending' then
    return jsonb_build_object('ok', false, 'already_resolved', true, 'status', v_req.status);
  end if;

  update public.audio_room_join_requests
  set status = v_dec, resolved_by = v_mod_id, resolved_at = now()
  where id = p_request_id;

  if v_dec = 'accepted' then
    insert into public.audio_room_participants (room_id, user_id, role, is_muted, is_speaking, is_connected)
    values (v_req.room_id, v_req.user_id, 'listener', true, false, true)
    on conflict (room_id, user_id) do update
    set role = 'listener', is_muted = true, is_speaking = false, is_connected = true, left_at = null;

    insert into public.audio_room_notifications (recipient_id, actor_id, room_id, type, message, payload)
    values (
      v_req.user_id,
      v_mod_id,
      v_req.room_id,
      'join_accepted',
      'Your request to join the room has been accepted.',
      jsonb_build_object('request_id', v_req.id)
    );
  else
    insert into public.audio_room_notifications (recipient_id, actor_id, room_id, type, message, payload)
    values (
      v_req.user_id,
      v_mod_id,
      v_req.room_id,
      'join_denied',
      'Your request to join the room has been denied.',
      jsonb_build_object('request_id', v_req.id)
    );
  end if;

  insert into public.audio_room_moderation_events (room_id, actor_id, target_user_id, action)
  values (v_req.room_id, v_mod_id, v_req.user_id, 'join_' || v_dec);

  return jsonb_build_object('ok', true, 'status', v_dec, 'room_id', v_req.room_id);
end;
$$;

-- 7. Raise Hand (10-second server-controlled countdown)
create or replace function public.request_to_speak(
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
  v_part public.audio_room_participants%rowtype;
  v_prof public.profiles%rowtype;
  v_req public.audio_room_speaker_requests%rowtype;
  v_mod record;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  perform public.expire_overdue_speaker_requests_internal(p_room_id);

  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found or v_room.status <> 'live' then
    raise exception 'ROOM_CLOSED';
  end if;

  select * into v_part
  from public.audio_room_participants
  where room_id = p_room_id and user_id = v_user_id and is_connected = true;

  if not found then
    raise exception 'NOT_IN_ROOM';
  end if;

  if v_part.role <> 'listener' then
    raise exception 'ALREADY_ON_STAGE';
  end if;

  select * into v_req
  from public.audio_room_speaker_requests
  where room_id = p_room_id and user_id = v_user_id and status = 'pending';

  if found then
    return jsonb_build_object(
      'id', v_req.id,
      'status', v_req.status,
      'expires_at', v_req.expires_at
    );
  end if;

  select * into v_prof from public.profiles where id = v_user_id;

  insert into public.audio_room_speaker_requests (room_id, user_id, status, expires_at)
  values (p_room_id, v_user_id, 'pending', now() + interval '10 seconds')
  returning * into v_req;

  for v_mod in
    select user_id from public.audio_room_participants
    where room_id = p_room_id and is_connected = true and role in ('host', 'admin')
  loop
    insert into public.audio_room_notifications (recipient_id, actor_id, room_id, type, message, payload)
    values (
      v_mod.user_id,
      v_user_id,
      p_room_id,
      'speaker_request',
      format('@%s is requesting permission to speak.', coalesce(v_prof.username, 'user')),
      jsonb_build_object('request_id', v_req.id, 'expires_at', v_req.expires_at, 'username', v_prof.username)
    );
  end loop;

  return jsonb_build_object(
    'id', v_req.id,
    'status', v_req.status,
    'expires_at', v_req.expires_at
  );
end;
$$;

-- 8. Resolve Speaker Request (Transactional, enforces 10s server expiration)
create or replace function public.resolve_speaker_request(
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
  v_mod_id uuid;
  v_req public.audio_room_speaker_requests%rowtype;
  v_mod_role text;
  v_dec text;
begin
  v_mod_id := public.verify_session_token(p_session_token);
  if v_mod_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  v_dec := lower(trim(coalesce(p_decision, '')));
  if v_dec not in ('accepted', 'denied') then
    raise exception 'INVALID_DECISION';
  end if;

  select * into v_req
  from public.audio_room_speaker_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'REQUEST_NOT_FOUND';
  end if;

  select role into v_mod_role
  from public.audio_room_participants
  where room_id = v_req.room_id and user_id = v_mod_id and is_connected = true;

  if v_mod_role not in ('host', 'admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if v_req.status <> 'pending' then
    return jsonb_build_object('ok', false, 'already_resolved', true, 'status', v_req.status);
  end if;

  -- Server-enforced 10s timeout check
  if v_req.expires_at <= now() then
    update public.audio_room_speaker_requests
    set status = 'expired', resolved_at = now()
    where id = p_request_id;

    insert into public.audio_room_notifications (recipient_id, room_id, type, message, payload)
    values (
      v_req.user_id,
      v_req.room_id,
      'speaker_expired',
      'Your request to speak has expired.',
      jsonb_build_object('request_id', v_req.id)
    );

    return jsonb_build_object('ok', false, 'expired', true, 'status', 'expired');
  end if;

  update public.audio_room_speaker_requests
  set status = v_dec, resolved_by = v_mod_id, resolved_at = now()
  where id = p_request_id;

  if v_dec = 'accepted' then
    update public.audio_room_participants
    set role = 'speaker', is_muted = true, is_speaking = false
    where room_id = v_req.room_id and user_id = v_req.user_id and is_connected = true;

    insert into public.audio_room_notifications (recipient_id, actor_id, room_id, type, message, payload)
    values (
      v_req.user_id,
      v_mod_id,
      v_req.room_id,
      'speaker_accepted',
      'Your request to speak has been accepted.',
      jsonb_build_object('request_id', v_req.id)
    );

    insert into public.audio_room_notifications (recipient_id, actor_id, room_id, type, message, payload)
    values (
      v_req.user_id,
      v_mod_id,
      v_req.room_id,
      'promoted_to_speaker',
      'You were moved to the Stage as a Speaker.',
      jsonb_build_object('request_id', v_req.id)
    );
  else
    insert into public.audio_room_notifications (recipient_id, actor_id, room_id, type, message, payload)
    values (
      v_req.user_id,
      v_mod_id,
      v_req.room_id,
      'speaker_denied',
      'Your request to speak has been denied.',
      jsonb_build_object('request_id', v_req.id)
    );
  end if;

  insert into public.audio_room_moderation_events (room_id, actor_id, target_user_id, action)
  values (v_req.room_id, v_mod_id, v_req.user_id, 'speaker_' || v_dec);

  return jsonb_build_object('ok', true, 'status', v_dec, 'user_id', v_req.user_id);
end;
$$;

-- 9. Moderate Participant (Mute, Move to Audience, Remove, Grant/Revoke Admin, Transfer Host)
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

  -- Admins cannot moderate Host or other Admins
  if v_actor_role = 'admin' and v_target_role in ('host', 'admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if v_act = 'mute_speaker' then
    update public.audio_room_participants
    set is_muted = true, is_speaking = false
    where room_id = p_room_id and user_id = p_target_user_id;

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

-- 10. Update Own Mic State (Strictly verifies Stage role on server)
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
      is_speaking = case when p_is_muted then false else p_is_speaking end
  where room_id = p_room_id and user_id = v_user_id;

  return jsonb_build_object('ok', true, 'is_muted', p_is_muted);
end;
$$;

-- 11. Leave Audio Room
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

  return jsonb_build_object('ok', true);
end;
$$;

-- 12. End Audio Room (Host Only)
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

-- 13. Get Full Room State (participants, pending requests for mods, my role)
create or replace function public.get_audio_room_state(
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
  v_my_part public.audio_room_participants%rowtype;
  v_participants jsonb;
  v_join_reqs jsonb := '[]'::jsonb;
  v_speaker_reqs jsonb := '[]'::jsonb;
  v_my_speaker_req jsonb := 'null'::jsonb;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  perform public.expire_overdue_speaker_requests_internal(p_room_id);

  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found then
    raise exception 'ROOM_NOT_FOUND';
  end if;

  select * into v_my_part
  from public.audio_room_participants
  where room_id = p_room_id and user_id = v_user_id and is_connected = true;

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
      pr.avatar_url,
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
        pr.avatar_url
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
        pr.avatar_url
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
  where sr.room_id = p_room_id and sr.user_id = v_user_id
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

-- 14. Fetch My Room Notifications
create or replace function public.get_my_audio_room_notifications(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_rows jsonb;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(n_obj order by created_at desc), '[]'::jsonb)
  into v_rows
  from (
    select id, actor_id, room_id, type, message, payload, is_read, created_at
    from public.audio_room_notifications
    where recipient_id = v_user_id
    order by created_at desc
    limit 30
  ) as n_obj;

  return v_rows;
end;
$$;
