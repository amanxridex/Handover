-- Migration 012: Private 1:1 Calling from Audio Rooms
-- Adds private_call_requests, private_call_sessions, rate limiting, and transactional RPCs.

create table if not exists public.private_call_requests (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid not null references public.profiles(id) on delete cascade,
  origin_room_id uuid references public.audio_rooms(id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'expired', 'cancelled', 'failed')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  resolved_at timestamptz,
  check (sender_id <> receiver_id)
);

create unique index if not exists uq_private_call_req_pending_pair
  on public.private_call_requests (sender_id, receiver_id)
  where status = 'pending';

create index if not exists idx_private_call_req_receiver
  on public.private_call_requests (receiver_id, status, created_at desc);

create table if not exists public.private_call_sessions (
  id uuid primary key default gen_random_uuid(),
  caller_id uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid not null references public.profiles(id) on delete cascade,
  origin_room_id uuid references public.audio_rooms(id) on delete set null,
  media_session_id text not null unique,
  media_token_caller text not null,
  media_token_receiver text not null,
  status text not null default 'connecting' check (status in ('connecting', 'active', 'reconnecting', 'ended', 'failed')),
  caller_muted boolean not null default false,
  receiver_muted boolean not null default false,
  caller_speaking boolean not null default false,
  receiver_speaking boolean not null default false,
  connected_at timestamptz,
  ended_at timestamptz,
  ended_by uuid references public.profiles(id) on delete set null,
  end_reason text,
  created_at timestamptz not null default now(),
  check (caller_id <> receiver_id)
);

-- A user can never participate in more than one active private call at a time
create unique index if not exists uq_private_call_active_caller
  on public.private_call_sessions (caller_id)
  where status in ('connecting', 'active', 'reconnecting');

create unique index if not exists uq_private_call_active_receiver
  on public.private_call_sessions (receiver_id)
  where status in ('connecting', 'active', 'reconnecting');

create table if not exists public.private_call_rate_limits (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  window_start timestamptz not null default now(),
  request_count integer not null default 0
);

alter table public.private_call_requests enable row level security;
alter table public.private_call_sessions enable row level security;
alter table public.private_call_rate_limits enable row level security;

-- Helper: expire any overdue 30-second private call requests
create or replace function public.expire_overdue_private_call_requests_internal()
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
    update public.private_call_requests pcr
    set status = 'expired',
        resolved_at = now()
    where pcr.status = 'pending'
      and pcr.expires_at <= now()
    returning pcr.id, pcr.sender_id, pcr.receiver_id, pcr.origin_room_id
  loop
    v_count := v_count + 1;
    insert into public.audio_room_notifications (recipient_id, actor_id, room_id, type, message, payload)
    values (
      v_req.sender_id,
      v_req.receiver_id,
      v_req.origin_room_id,
      'private_call_expired',
      'No answer.',
      jsonb_build_object('request_id', v_req.id)
    );
  end loop;
  return v_count;
end;
$$;

-- Helper: check if user is currently busy in another call or pending incoming/outgoing call
create or replace function public.is_user_busy_for_call(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if exists (
    select 1 from public.private_call_sessions
    where status in ('connecting', 'active', 'reconnecting')
      and (caller_id = p_user_id or receiver_id = p_user_id)
  ) then
    return true;
  end if;

  if exists (
    select 1 from public.private_call_requests
    where status = 'pending'
      and expires_at > now()
      and (sender_id = p_user_id or receiver_id = p_user_id)
  ) then
    return true;
  end if;

  return false;
end;
$$;

-- 1. Get Participant Profile for Drawer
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
    'avatar_url', v_prof.avatar_url,
    'bio', coalesce(v_prof.bio, v_prof.company_pitch, ''),
    'online', coalesce(v_part.is_connected, false),
    'room_role', coalesce(v_part.role, 'listener'),
    'is_busy', v_busy
  );
end;
$$;

-- 2. Request 1:1 Private Call (30s server-enforced expiry + rate limiting + busy checks)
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

  -- Rate limit: max 12 call requests per 60s per sender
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

  -- Check both users are connected in the origin room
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

  -- Host ownership protection: Host with other participants must transfer or end room first
  if v_sender_role = 'host' then
    select count(*)::integer into v_other_count
    from public.audio_room_participants
    where room_id = p_origin_room_id and is_connected = true and user_id not in (v_sender_id, p_receiver_id);
    if v_other_count > 0 then
      raise exception 'HOST_TRANSFER_REQUIRED';
    end if;
  end if;

  -- Availability check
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

-- 3. Cancel Outgoing 1:1 Call Request
create or replace function public.cancel_private_call_request(
  p_session_token text,
  p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_req public.private_call_requests%rowtype;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select * into v_req from public.private_call_requests where id = p_request_id for update;
  if not found then
    raise exception 'REQUEST_NOT_FOUND';
  end if;

  if v_req.sender_id <> v_user_id then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if v_req.status <> 'pending' then
    return jsonb_build_object('ok', false, 'status', v_req.status);
  end if;

  update public.private_call_requests
  set status = 'cancelled', resolved_at = now()
  where id = p_request_id;

  return jsonb_build_object('ok', true, 'status', 'cancelled', 'receiver_id', v_req.receiver_id);
end;
$$;

-- 4. Respond to Incoming 1:1 Call Request (Accept / Decline)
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

  -- Acceptance: verify neither user entered another active call
  if exists (
    select 1 from public.private_call_sessions
    where status in ('connecting', 'active', 'reconnecting')
      and (caller_id in (v_req.sender_id, v_receiver_id) or receiver_id in (v_req.sender_id, v_receiver_id))
  ) then
    raise exception 'USER_BUSY';
  end if;

  -- Host ownership protection for receiver
  if v_req.origin_room_id is not null then
    select role into v_receiver_role
    from public.audio_room_participants
    where room_id = v_req.origin_room_id and user_id = v_receiver_id and is_connected = true;

    if v_receiver_role = 'host' then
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

  -- Disconnect both users from the origin room and revoke speaker publishing permissions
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

-- 5. Mark Private Call Connected (starts call duration timer)
create or replace function public.mark_private_call_connected(
  p_session_token text,
  p_session_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_sess public.private_call_sessions%rowtype;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select * into v_sess from public.private_call_sessions where id = p_session_id;
  if not found or (v_sess.caller_id <> v_user_id and v_sess.receiver_id <> v_user_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if v_sess.status in ('ended', 'failed') then
    return jsonb_build_object('ok', false, 'status', v_sess.status);
  end if;

  update public.private_call_sessions
  set status = 'active',
      connected_at = coalesce(connected_at, now())
  where id = p_session_id
  returning * into v_sess;

  return jsonb_build_object('ok', true, 'status', v_sess.status, 'connected_at', v_sess.connected_at);
end;
$$;

-- 6. Update Private Call Mic/Speaking State
create or replace function public.update_private_call_media_state(
  p_session_token text,
  p_session_id uuid,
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
  v_sess public.private_call_sessions%rowtype;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select * into v_sess from public.private_call_sessions where id = p_session_id;
  if not found or (v_sess.caller_id <> v_user_id and v_sess.receiver_id <> v_user_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if v_sess.caller_id = v_user_id then
    update public.private_call_sessions
    set caller_muted = p_is_muted,
        caller_speaking = case when p_is_muted then false else p_is_speaking end
    where id = p_session_id;
  else
    update public.private_call_sessions
    set receiver_muted = p_is_muted,
        receiver_speaking = case when p_is_muted then false else p_is_speaking end
    where id = p_session_id;
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

-- 7. End Private 1:1 Call for Both Participants
create or replace function public.end_private_call(
  p_session_token text,
  p_session_id uuid,
  p_reason text default 'completed'
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_sess public.private_call_sessions%rowtype;
  v_other_id uuid;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select * into v_sess from public.private_call_sessions where id = p_session_id for update;
  if not found or (v_sess.caller_id <> v_user_id and v_sess.receiver_id <> v_user_id) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  if v_sess.status in ('ended', 'failed') then
    return jsonb_build_object('ok', true, 'already_ended', true, 'origin_room_id', v_sess.origin_room_id);
  end if;

  update public.private_call_sessions
  set status = 'ended',
      ended_at = now(),
      ended_by = v_user_id,
      end_reason = coalesce(nullif(trim(p_reason), ''), 'completed'),
      caller_speaking = false,
      receiver_speaking = false
  where id = p_session_id;

  v_other_id := case when v_sess.caller_id = v_user_id then v_sess.receiver_id else v_sess.caller_id end;

  insert into public.audio_room_notifications (recipient_id, actor_id, room_id, type, message)
  values (v_other_id, v_user_id, v_sess.origin_room_id, 'private_call_ended', 'Call ended.');

  return jsonb_build_object('ok', true, 'other_user_id', v_other_id, 'origin_room_id', v_sess.origin_room_id);
end;
$$;

-- 8. Get Authenticated User's Private Call State (Incoming/Outgoing/Active Session)
create or replace function public.get_my_private_call_state(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_in_req jsonb := 'null'::jsonb;
  v_out_req jsonb := 'null'::jsonb;
  v_active_sess jsonb := 'null'::jsonb;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  perform public.expire_overdue_private_call_requests_internal();

  select jsonb_build_object(
    'id', r.id,
    'sender_id', r.sender_id,
    'receiver_id', r.receiver_id,
    'origin_room_id', r.origin_room_id,
    'status', r.status,
    'expires_at', r.expires_at,
    'remaining_ms', greatest(0, floor(extract(epoch from (r.expires_at - now())) * 1000))::integer,
    'sender_name', p.full_name,
    'sender_username', p.username,
    'sender_avatar', p.avatar_url
  )
  into v_in_req
  from public.private_call_requests r
  join public.profiles p on p.id = r.sender_id
  where r.receiver_id = v_user_id and r.status = 'pending'
  order by r.created_at desc
  limit 1;

  select jsonb_build_object(
    'id', r.id,
    'sender_id', r.sender_id,
    'receiver_id', r.receiver_id,
    'origin_room_id', r.origin_room_id,
    'status', r.status,
    'expires_at', r.expires_at,
    'remaining_ms', greatest(0, floor(extract(epoch from (r.expires_at - now())) * 1000))::integer,
    'receiver_name', p.full_name,
    'receiver_username', p.username,
    'receiver_avatar', p.avatar_url
  )
  into v_out_req
  from public.private_call_requests r
  join public.profiles p on p.id = r.receiver_id
  where r.sender_id = v_user_id and r.status = 'pending'
  order by r.created_at desc
  limit 1;

  select jsonb_build_object(
    'id', s.id,
    'caller_id', s.caller_id,
    'receiver_id', s.receiver_id,
    'origin_room_id', s.origin_room_id,
    'media_session_id', s.media_session_id,
    'media_token', case when s.caller_id = v_user_id then s.media_token_caller else s.media_token_receiver end,
    'status', s.status,
    'connected_at', s.connected_at,
    'caller_muted', s.caller_muted,
    'receiver_muted', s.receiver_muted,
    'caller_speaking', s.caller_speaking,
    'receiver_speaking', s.receiver_speaking,
    'caller_name', pc.full_name,
    'caller_username', pc.username,
    'caller_avatar', pc.avatar_url,
    'receiver_name', pr.full_name,
    'receiver_username', pr.username,
    'receiver_avatar', pr.avatar_url,
    'origin_room_active', coalesce((select ar.status = 'live' from public.audio_rooms ar where ar.id = s.origin_room_id), false)
  )
  into v_active_sess
  from public.private_call_sessions s
  join public.profiles pc on pc.id = s.caller_id
  join public.profiles pr on pr.id = s.receiver_id
  where s.status in ('connecting', 'active', 'reconnecting')
    and (s.caller_id = v_user_id or s.receiver_id = v_user_id)
  order by s.created_at desc
  limit 1;

  return jsonb_build_object(
    'incoming_request', v_in_req,
    'outgoing_request', v_out_req,
    'active_session', v_active_sess
  );
end;
$$;
