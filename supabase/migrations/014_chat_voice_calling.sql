-- Migration 014: Production-Grade Native Voice Calling Inside Personal Chats
-- Extends Handover's calling infrastructure to a unified server-authoritative Call Engine
-- supporting CHAT and AUDIO_ROOM origins, device push tokens, blocks, call events, and call history.

-- 1. User blocking (bidirectional enforcement for calls and direct messages)
create table if not exists public.user_blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create index if not exists idx_user_blocks_blocked
  on public.user_blocks (blocked_id, blocker_id);

alter table public.user_blocks enable row level security;

drop policy if exists "Block direct access to user_blocks" on public.user_blocks;
create policy "Block direct access to user_blocks"
  on public.user_blocks for all using (false) with check (false);

-- 2. Registered user devices for FCM (Android), PushKit/APNs (iOS), and Web Push
create table if not exists public.user_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  installation_id text not null,
  platform text not null check (platform in ('android', 'ios', 'web')),
  push_token text not null,
  push_token_type text not null check (push_token_type in ('fcm', 'apns_voip', 'apns', 'web_push')),
  app_version text not null default '',
  notifications_enabled boolean not null default true,
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, installation_id, push_token_type)
);

create index if not exists idx_user_devices_active_user
  on public.user_devices (user_id, platform)
  where revoked_at is null and notifications_enabled = true;

create index if not exists idx_user_devices_token
  on public.user_devices (push_token);

drop trigger if exists trg_user_devices_updated_at on public.user_devices;
create trigger trg_user_devices_updated_at
  before update on public.user_devices
  for each row
  execute function public.set_updated_at();

alter table public.user_devices enable row level security;

-- Push tokens must never be readable by any client via PostgREST
drop policy if exists "Block direct access to user_devices" on public.user_devices;
create policy "Block direct access to user_devices"
  on public.user_devices for all using (false) with check (false);

-- 3. Voice call privacy & notification preferences on user_settings
alter table public.user_settings
  add column if not exists allow_voice_calls boolean not null default true,
  add column if not exists who_can_call text not null default 'everyone' check (who_can_call in ('everyone', 'following', 'nobody')),
  add column if not exists call_notifications_enabled boolean not null default true,
  add column if not exists call_ringtone_enabled boolean not null default true,
  add column if not exists call_vibration_enabled boolean not null default true,
  add column if not exists call_lockscreen_preview boolean not null default true;

-- 4. Authoritative call_sessions (unified CHAT + AUDIO_ROOM lifecycle)
create table if not exists public.call_sessions (
  id uuid primary key default gen_random_uuid(),
  caller_id uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid not null references public.profiles(id) on delete cascade,
  conversation_id text not null,
  origin_room_id uuid references public.audio_rooms(id) on delete set null,
  origin_type text not null default 'CHAT' check (origin_type in ('CHAT', 'AUDIO_ROOM')),
  media_session_id text not null unique,
  media_token_caller text not null,
  media_token_receiver text not null,
  state text not null default 'INITIATED' check (
    state in (
      'INITIATED',
      'RINGING',
      'ACCEPTED',
      'CONNECTING',
      'ACTIVE',
      'RECONNECTING',
      'DECLINED',
      'CANCELLED',
      'MISSED',
      'BUSY',
      'FAILED',
      'ENDED'
    )
  ),
  state_version integer not null default 1,
  caller_muted boolean not null default false,
  receiver_muted boolean not null default false,
  caller_speaking boolean not null default false,
  receiver_speaking boolean not null default false,
  idempotency_key text,
  created_at timestamptz not null default now(),
  ringing_at timestamptz,
  accepted_at timestamptz,
  connected_at timestamptz,
  expires_at timestamptz not null,
  ended_at timestamptz,
  ended_by uuid references public.profiles(id) on delete set null,
  end_reason text,
  check (caller_id <> receiver_id)
);

-- Enforce single active or pending call per user
create unique index if not exists uq_call_sessions_active_caller
  on public.call_sessions (caller_id)
  where state in ('INITIATED', 'RINGING', 'ACCEPTED', 'CONNECTING', 'ACTIVE', 'RECONNECTING');

create unique index if not exists uq_call_sessions_active_receiver
  on public.call_sessions (receiver_id)
  where state in ('INITIATED', 'RINGING', 'ACCEPTED', 'CONNECTING', 'ACTIVE', 'RECONNECTING');

create unique index if not exists uq_call_sessions_idempotency
  on public.call_sessions (caller_id, idempotency_key)
  where idempotency_key is not null;

create index if not exists idx_call_sessions_expiring
  on public.call_sessions (expires_at)
  where state in ('INITIATED', 'RINGING');

create index if not exists idx_call_sessions_participants
  on public.call_sessions (caller_id, receiver_id, created_at desc);

alter table public.call_sessions enable row level security;

drop policy if exists "Block direct access to call_sessions" on public.call_sessions;
create policy "Block direct access to call_sessions"
  on public.call_sessions for all using (false) with check (false);

-- 5. Immutable call_events audit & replay log
create table if not exists public.call_events (
  id uuid primary key default gen_random_uuid(),
  call_id uuid not null references public.call_sessions(id) on delete cascade,
  event_type text not null,
  event_version integer not null,
  actor_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);

create index if not exists idx_call_events_call_version
  on public.call_events (call_id, event_version asc);

alter table public.call_events enable row level security;

drop policy if exists "Block direct access to call_events" on public.call_events;
create policy "Block direct access to call_events"
  on public.call_events for all using (false) with check (false);

-- 6. Persistent per-participant call_history
create table if not exists public.call_history (
  id uuid primary key default gen_random_uuid(),
  call_id uuid not null references public.call_sessions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  peer_id uuid not null references public.profiles(id) on delete cascade,
  conversation_id text not null,
  origin_type text not null default 'CHAT' check (origin_type in ('CHAT', 'AUDIO_ROOM')),
  direction text not null check (direction in ('outgoing', 'incoming')),
  outcome text not null check (outcome in ('completed', 'missed', 'declined', 'cancelled', 'busy', 'failed')),
  duration_seconds integer not null default 0,
  created_at timestamptz not null default now(),
  unique (call_id, user_id)
);

create index if not exists idx_call_history_user_created
  on public.call_history (user_id, created_at desc);

create index if not exists idx_call_history_user_outcome
  on public.call_history (user_id, outcome, created_at desc);

create index if not exists idx_call_history_conv
  on public.call_history (user_id, peer_id, created_at asc);

alter table public.call_history enable row level security;

drop policy if exists "Block direct access to call_history" on public.call_history;
create policy "Block direct access to call_history"
  on public.call_history for all using (false) with check (false);

-- 7. Canonical conversation ID helper
create or replace function public.canonical_conversation_id(p_user_a uuid, p_user_b uuid)
returns text
language sql
immutable
as $$
  select case
    when p_user_a::text < p_user_b::text then p_user_a::text || ':' || p_user_b::text
    else p_user_b::text || ':' || p_user_a::text
  end;
$$;

-- 8. Bidirectional block check helper
create or replace function public.is_either_user_blocked(p_user_a uuid, p_user_b uuid)
returns boolean
language sql
security definer
set search_path = public, extensions
as $$
  select exists (
    select 1 from public.user_blocks
    where (blocker_id = p_user_a and blocked_id = p_user_b)
       or (blocker_id = p_user_b and blocked_id = p_user_a)
  );
$$;

-- 9. Unified availability check across call_sessions and legacy private_call_* tables
create or replace function public.is_user_busy_for_call(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if exists (
    select 1 from public.call_sessions
    where (caller_id = p_user_id or receiver_id = p_user_id)
      and (
        state in ('ACCEPTED', 'CONNECTING', 'ACTIVE', 'RECONNECTING')
        or (state in ('INITIATED', 'RINGING') and expires_at > now())
      )
  ) then
    return true;
  end if;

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

-- 10. Record idempotent call_history rows and enqueue outbox event when call reaches terminal state
create or replace function public.finalize_call_history_internal(p_call public.call_sessions)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_outcome text;
  v_duration integer := 0;
begin
  v_outcome := case p_call.state
    when 'ENDED' then case when p_call.connected_at is not null then 'completed' else 'cancelled' end
    when 'MISSED' then 'missed'
    when 'DECLINED' then 'declined'
    when 'CANCELLED' then 'cancelled'
    when 'BUSY' then 'busy'
    else 'failed'
  end;

  if p_call.connected_at is not null and p_call.ended_at is not null then
    v_duration := greatest(0, floor(extract(epoch from (p_call.ended_at - p_call.connected_at)))::integer);
  end if;

  insert into public.call_history (
    call_id, user_id, peer_id, conversation_id, origin_type, direction, outcome, duration_seconds, created_at
  )
  values (
    p_call.id, p_call.caller_id, p_call.receiver_id, p_call.conversation_id,
    p_call.origin_type, 'outgoing', v_outcome, v_duration, coalesce(p_call.ended_at, now())
  )
  on conflict (call_id, user_id) do nothing;

  insert into public.call_history (
    call_id, user_id, peer_id, conversation_id, origin_type, direction, outcome, duration_seconds, created_at
  )
  values (
    p_call.id, p_call.receiver_id, p_call.caller_id, p_call.conversation_id,
    p_call.origin_type, 'incoming', v_outcome, v_duration, coalesce(p_call.ended_at, now())
  )
  on conflict (call_id, user_id) do nothing;
end;
$$;

-- 11. Format call payload consistently for API, WebSocket, and UI
create or replace function public.format_call_session_json(
  p_call public.call_sessions,
  p_viewer_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_caller public.profiles%rowtype;
  v_receiver public.profiles%rowtype;
begin
  select * into v_caller from public.profiles where id = p_call.caller_id;
  select * into v_receiver from public.profiles where id = p_call.receiver_id;

  return jsonb_build_object(
    'id', p_call.id,
    'call_id', p_call.id,
    'caller_id', p_call.caller_id,
    'receiver_id', p_call.receiver_id,
    'conversation_id', p_call.conversation_id,
    'origin_room_id', p_call.origin_room_id,
    'origin_type', p_call.origin_type,
    'media_session_id', p_call.media_session_id,
    'media_token', case
      when p_viewer_id = p_call.caller_id then p_call.media_token_caller
      when p_viewer_id = p_call.receiver_id then p_call.media_token_receiver
      else null
    end,
    'state', p_call.state,
    'state_version', p_call.state_version,
    'caller_muted', p_call.caller_muted,
    'receiver_muted', p_call.receiver_muted,
    'caller_speaking', p_call.caller_speaking,
    'receiver_speaking', p_call.receiver_speaking,
    'created_at', p_call.created_at,
    'ringing_at', p_call.ringing_at,
    'accepted_at', p_call.accepted_at,
    'connected_at', p_call.connected_at,
    'expires_at', p_call.expires_at,
    'ended_at', p_call.ended_at,
    'ended_by', p_call.ended_by,
    'end_reason', p_call.end_reason,
    'remaining_ms', greatest(0, floor(extract(epoch from (p_call.expires_at - now())) * 1000))::integer,
    'caller_name', coalesce(v_caller.full_name, v_caller.username, 'Handover Member'),
    'caller_username', coalesce(v_caller.username, ''),
    'caller_avatar', coalesce(v_caller.avatar_url, ''),
    'receiver_name', coalesce(v_receiver.full_name, v_receiver.username, 'Handover Member'),
    'receiver_username', coalesce(v_receiver.username, ''),
    'receiver_avatar', coalesce(v_receiver.avatar_url, ''),
    'origin_room_active', coalesce((select ar.status = 'live' from public.audio_rooms ar where ar.id = p_call.origin_room_id), false)
  );
end;
$$;

-- 12. Device registration & revocation RPCs
create or replace function public.register_user_device(
  p_session_token text,
  p_installation_id text,
  p_platform text,
  p_push_token text,
  p_push_token_type text,
  p_app_version text default '',
  p_notifications_enabled boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_inst text := left(btrim(coalesce(p_installation_id, '')), 128);
  v_plat text := lower(btrim(coalesce(p_platform, '')));
  v_tok text := left(btrim(coalesce(p_push_token, '')), 2048);
  v_type text := lower(btrim(coalesce(p_push_token_type, '')));
  v_row public.user_devices%rowtype;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  if v_inst = '' or v_tok = '' or v_plat not in ('android', 'ios', 'web') or v_type not in ('fcm', 'apns_voip', 'apns', 'web_push') then
    return jsonb_build_object('ok', false, 'error', 'INVALID_DEVICE_PAYLOAD');
  end if;

  -- Account switching safety: detach this push token from any previous user on the same device
  update public.user_devices
  set revoked_at = now(), updated_at = now()
  where push_token = v_tok
    and push_token_type = v_type
    and user_id <> v_user_id
    and revoked_at is null;

  insert into public.user_devices (
    user_id, installation_id, platform, push_token, push_token_type,
    app_version, notifications_enabled, last_seen_at, revoked_at
  )
  values (
    v_user_id, v_inst, v_plat, v_tok, v_type,
    left(coalesce(p_app_version, ''), 40), coalesce(p_notifications_enabled, true), now(), null
  )
  on conflict (user_id, installation_id, push_token_type) do update set
    platform = excluded.platform,
    push_token = excluded.push_token,
    app_version = excluded.app_version,
    notifications_enabled = excluded.notifications_enabled,
    last_seen_at = now(),
    revoked_at = null,
    updated_at = now()
  returning * into v_row;

  return jsonb_build_object('ok', true, 'device_id', v_row.id, 'platform', v_row.platform, 'push_token_type', v_row.push_token_type);
end;
$$;

create or replace function public.unregister_user_device(
  p_session_token text,
  p_installation_id text default null,
  p_push_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_count integer := 0;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  update public.user_devices
  set revoked_at = now(), updated_at = now()
  where user_id = v_user_id
    and revoked_at is null
    and (
      (nullif(btrim(coalesce(p_installation_id, '')), '') is not null and installation_id = btrim(p_installation_id))
      or (nullif(btrim(coalesce(p_push_token, '')), '') is not null and push_token = btrim(p_push_token))
      or (nullif(btrim(coalesce(p_installation_id, '')), '') is null and nullif(btrim(coalesce(p_push_token, '')), '') is null)
    );

  get diagnostics v_count = row_count;
  return jsonb_build_object('ok', true, 'revoked_count', v_count);
end;
$$;

-- 13. Call privacy settings & blocking RPCs
create or replace function public.get_call_privacy_settings(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_us public.user_settings%rowtype;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  select * into v_us from public.user_settings where profile_id = v_user_id;

  return jsonb_build_object(
    'ok', true,
    'allow_voice_calls', coalesce(v_us.allow_voice_calls, true),
    'who_can_call', coalesce(v_us.who_can_call, 'everyone'),
    'call_notifications_enabled', coalesce(v_us.call_notifications_enabled, true),
    'call_ringtone_enabled', coalesce(v_us.call_ringtone_enabled, true),
    'call_vibration_enabled', coalesce(v_us.call_vibration_enabled, true),
    'call_lockscreen_preview', coalesce(v_us.call_lockscreen_preview, true)
  );
end;
$$;

create or replace function public.save_call_privacy_settings(
  p_session_token text,
  p_allow_voice_calls boolean default null,
  p_who_can_call text default null,
  p_call_notifications_enabled boolean default null,
  p_call_ringtone_enabled boolean default null,
  p_call_vibration_enabled boolean default null,
  p_call_lockscreen_preview boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_who text;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  perform set_config('handover.trusted_rpc', '1', true);

  v_who := case
    when p_who_can_call in ('everyone', 'following', 'nobody') then p_who_can_call
    else null
  end;

  insert into public.user_settings (
    profile_id, allow_voice_calls, who_can_call, call_notifications_enabled,
    call_ringtone_enabled, call_vibration_enabled, call_lockscreen_preview
  )
  values (
    v_user_id,
    coalesce(p_allow_voice_calls, true),
    coalesce(v_who, 'everyone'),
    coalesce(p_call_notifications_enabled, true),
    coalesce(p_call_ringtone_enabled, true),
    coalesce(p_call_vibration_enabled, true),
    coalesce(p_call_lockscreen_preview, true)
  )
  on conflict (profile_id) do update set
    allow_voice_calls = coalesce(p_allow_voice_calls, public.user_settings.allow_voice_calls),
    who_can_call = coalesce(v_who, public.user_settings.who_can_call),
    call_notifications_enabled = coalesce(p_call_notifications_enabled, public.user_settings.call_notifications_enabled),
    call_ringtone_enabled = coalesce(p_call_ringtone_enabled, public.user_settings.call_ringtone_enabled),
    call_vibration_enabled = coalesce(p_call_vibration_enabled, public.user_settings.call_vibration_enabled),
    call_lockscreen_preview = coalesce(p_call_lockscreen_preview, public.user_settings.call_lockscreen_preview);

  return public.get_call_privacy_settings(p_session_token);
end;
$$;

create or replace function public.block_user_for_calls(p_session_token text, p_target_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null or p_target_id is null or p_target_id = v_user_id then
    return jsonb_build_object('ok', false, 'error', 'INVALID_TARGET');
  end if;

  insert into public.user_blocks (blocker_id, blocked_id)
  values (v_user_id, p_target_id)
  on conflict do nothing;

  return jsonb_build_object('ok', true, 'blocked', true);
end;
$$;

create or replace function public.unblock_user_for_calls(p_session_token text, p_target_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null or p_target_id is null then
    return jsonb_build_object('ok', false, 'error', 'INVALID_TARGET');
  end if;

  delete from public.user_blocks
  where blocker_id = v_user_id and blocked_id = p_target_id;

  return jsonb_build_object('ok', true, 'blocked', false);
end;
$$;

create or replace function public.get_blocked_users_for_calls(p_session_token text)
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
    return '[]'::jsonb;
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'fullName', coalesce(p.full_name, p.username, 'Handover Member'),
        'username', coalesce(p.username, ''),
        'avatar', coalesce(p.avatar_url, ''),
        'blockedAt', b.created_at
      )
      order by b.created_at desc
    ),
    '[]'::jsonb
  )
  into v_rows
  from public.user_blocks b
  join public.profiles p on p.id = b.blocked_id
  where b.blocker_id = v_user_id;

  return v_rows;
end;
$$;

-- 14. Expire overdue ringing calls (30s backend-enforced timeout)
create or replace function public.expire_overdue_voice_calls_internal()
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_call public.call_sessions%rowtype;
  v_expired jsonb := '[]'::jsonb;
begin
  for v_call in
    update public.call_sessions cs
    set state = 'MISSED',
        state_version = cs.state_version + 1,
        ended_at = now(),
        end_reason = 'no_answer'
    where cs.state in ('INITIATED', 'RINGING')
      and cs.expires_at <= now()
    returning *
  loop
    insert into public.call_events (call_id, event_type, event_version, actor_id, metadata)
    values (v_call.id, 'call.missed', v_call.state_version, null, jsonb_build_object('reason', 'no_answer'));

    perform public.finalize_call_history_internal(v_call);

    insert into public.event_outbox (topic, event_type, payload)
    values
      (
        'call_user:' || v_call.caller_id::text,
        'call.missed',
        jsonb_build_object('call', public.format_call_session_json(v_call, v_call.caller_id), 'state_version', v_call.state_version)
      ),
      (
        'call_user:' || v_call.receiver_id::text,
        'call.missed',
        jsonb_build_object('call', public.format_call_session_json(v_call, v_call.receiver_id), 'state_version', v_call.state_version)
      ),
      (
        'call_user:' || v_call.receiver_id::text,
        'call.notification.dismiss',
        jsonb_build_object('call_id', v_call.id, 'reason', 'missed', 'state_version', v_call.state_version)
      );

    v_expired := v_expired || jsonb_build_array(
      jsonb_build_object(
        'call_id', v_call.id,
        'caller_id', v_call.caller_id,
        'receiver_id', v_call.receiver_id,
        'state_version', v_call.state_version
      )
    );
  end loop;

  return v_expired;
end;
$$;

-- 15. Initiate Call (CHAT or AUDIO_ROOM)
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

  -- Idempotency check
  if v_idem is not null then
    select * into v_call
    from public.call_sessions
    where caller_id = v_caller_id and idempotency_key = v_idem
    limit 1;
    if found then
      return jsonb_build_object('ok', true, 'idempotent', true, 'call', public.format_call_session_json(v_call, v_caller_id));
    end if;
  end if;

  -- Rate limit: max 12 call attempts per 60s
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

  -- Verify receiver exists
  select * into v_receiver_prof from public.profiles where id = p_receiver_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'RECEIVER_NOT_FOUND');
  end if;

  -- Check bidirectional blocks
  if public.is_either_user_blocked(v_caller_id, p_receiver_id) then
    return jsonb_build_object('ok', false, 'error', 'USER_BLOCKED');
  end if;

  -- Check receiver call privacy preferences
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

  -- Audio room validation if origin is AUDIO_ROOM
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

    if v_sender_role = 'host' then
      select count(*)::integer into v_other_count
      from public.audio_room_participants
      where room_id = p_origin_room_id and is_connected = true and user_id not in (v_caller_id, p_receiver_id);
      if v_other_count > 0 then
        return jsonb_build_object('ok', false, 'error', 'HOST_TRANSFER_REQUIRED');
      end if;
    end if;
  end if;

  v_conv_id := public.canonical_conversation_id(v_caller_id, p_receiver_id);

  -- Check caller availability
  if public.is_user_busy_for_call(v_caller_id) then
    return jsonb_build_object('ok', false, 'error', 'CALLER_BUSY');
  end if;

  -- Check receiver availability; if busy, persist BUSY outcome for caller history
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

  -- Insert active INITIATED call session (partial unique index prevents simultaneous race conditions)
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

-- 16. Mark Call Ringing (ONLY called when recipient device confirms alert presentation)
create or replace function public.mark_call_ringing(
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

  if v_call.state = 'RINGING' then
    return jsonb_build_object('ok', true, 'idempotent', true, 'call', public.format_call_session_json(v_call, v_user_id));
  end if;

  if v_call.state <> 'INITIATED' or v_call.expires_at <= now() then
    return jsonb_build_object('ok', false, 'error', 'INVALID_STATE', 'state', v_call.state);
  end if;

  update public.call_sessions
  set state = 'RINGING',
      state_version = state_version + 1,
      ringing_at = coalesce(ringing_at, now())
  where id = p_call_id
  returning * into v_call;

  insert into public.call_events (call_id, event_type, event_version, actor_id, metadata)
  values (v_call.id, 'call.ringing', v_call.state_version, v_user_id, jsonb_build_object('device_id', p_device_id));

  insert into public.event_outbox (topic, event_type, payload)
  values (
    'call_user:' || v_call.caller_id::text,
    'call.ringing',
    jsonb_build_object('call', public.format_call_session_json(v_call, v_call.caller_id), 'state_version', v_call.state_version)
  );

  return jsonb_build_object('ok', true, 'call', public.format_call_session_json(v_call, v_user_id));
end;
$$;

-- 17. Accept Voice Call (atomic across devices)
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
  v_other_count integer := 0;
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

  if v_call.state in ('ACCEPTED', 'CONNECTING', 'ACTIVE') then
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

  -- Check if receiver is in another active call or hosted room with other participants
  if exists (
    select 1 from public.call_sessions
    where id <> p_call_id
      and state in ('ACCEPTED', 'CONNECTING', 'ACTIVE', 'RECONNECTING')
      and (caller_id = v_user_id or receiver_id = v_user_id)
  ) then
    return jsonb_build_object('ok', false, 'error', 'USER_BUSY');
  end if;

  -- Preserve host ownership rules if receiver is currently hosting an audio room
  select room_id, role into v_call.origin_room_id, v_receiver_role
  from public.audio_room_participants
  where user_id = v_user_id and is_connected = true
  limit 1;

  if v_receiver_role = 'host' then
    select count(*)::integer into v_other_count
    from public.audio_room_participants
    where room_id = v_call.origin_room_id
      and is_connected = true
      and user_id not in (v_call.caller_id, v_user_id);
    if v_other_count > 0 then
      return jsonb_build_object('ok', false, 'error', 'HOST_TRANSFER_REQUIRED');
    end if;
  end if;

  update public.call_sessions
  set state = 'ACCEPTED',
      state_version = state_version + 1,
      accepted_at = now()
  where id = p_call_id
  returning * into v_call;

  -- Disconnect participants from any active audio room to prevent audio leakage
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

-- 18. Decline Voice Call
create or replace function public.decline_voice_call(
  p_session_token text,
  p_call_id uuid,
  p_reason text default 'declined'
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_call public.call_sessions%rowtype;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  select * into v_call from public.call_sessions where id = p_call_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'CALL_NOT_FOUND');
  end if;

  if v_call.receiver_id <> v_user_id then
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;

  if v_call.state in ('DECLINED', 'CANCELLED', 'MISSED', 'BUSY', 'FAILED', 'ENDED') then
    return jsonb_build_object('ok', true, 'idempotent', true, 'call', public.format_call_session_json(v_call, v_user_id));
  end if;

  if v_call.state not in ('INITIATED', 'RINGING') then
    return jsonb_build_object('ok', false, 'error', 'INVALID_STATE', 'state', v_call.state);
  end if;

  update public.call_sessions
  set state = 'DECLINED',
      state_version = state_version + 1,
      ended_at = now(),
      ended_by = v_user_id,
      end_reason = coalesce(nullif(btrim(p_reason), ''), 'declined')
  where id = p_call_id
  returning * into v_call;

  insert into public.call_events (call_id, event_type, event_version, actor_id, metadata)
  values (v_call.id, 'call.declined', v_call.state_version, v_user_id, jsonb_build_object('reason', v_call.end_reason));

  perform public.finalize_call_history_internal(v_call);

  insert into public.event_outbox (topic, event_type, payload)
  values
    (
      'call_user:' || v_call.caller_id::text,
      'call.declined',
      jsonb_build_object('call', public.format_call_session_json(v_call, v_call.caller_id), 'state_version', v_call.state_version)
    ),
    (
      'call_user:' || v_call.receiver_id::text,
      'call.notification.dismiss',
      jsonb_build_object('call_id', v_call.id, 'reason', 'declined', 'state_version', v_call.state_version)
    );

  return jsonb_build_object('ok', true, 'call', public.format_call_session_json(v_call, v_user_id));
end;
$$;

-- 19. Cancel Voice Call (caller cancels before acceptance)
create or replace function public.cancel_voice_call(
  p_session_token text,
  p_call_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_call public.call_sessions%rowtype;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  select * into v_call from public.call_sessions where id = p_call_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'CALL_NOT_FOUND');
  end if;

  if v_call.caller_id <> v_user_id then
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;

  if v_call.state in ('DECLINED', 'CANCELLED', 'MISSED', 'BUSY', 'FAILED', 'ENDED') then
    return jsonb_build_object('ok', true, 'idempotent', true, 'call', public.format_call_session_json(v_call, v_user_id));
  end if;

  if v_call.state not in ('INITIATED', 'RINGING') then
    return jsonb_build_object('ok', false, 'error', 'ALREADY_ACCEPTED', 'state', v_call.state);
  end if;

  update public.call_sessions
  set state = 'CANCELLED',
      state_version = state_version + 1,
      ended_at = now(),
      ended_by = v_user_id,
      end_reason = 'cancelled_by_caller'
  where id = p_call_id
  returning * into v_call;

  insert into public.call_events (call_id, event_type, event_version, actor_id, metadata)
  values (v_call.id, 'call.cancelled', v_call.state_version, v_user_id, '{}'::jsonb);

  perform public.finalize_call_history_internal(v_call);

  insert into public.event_outbox (topic, event_type, payload)
  values
    (
      'call_user:' || v_call.receiver_id::text,
      'call.cancelled',
      jsonb_build_object('call', public.format_call_session_json(v_call, v_call.receiver_id), 'state_version', v_call.state_version)
    ),
    (
      'call_user:' || v_call.receiver_id::text,
      'call.notification.dismiss',
      jsonb_build_object('call_id', v_call.id, 'reason', 'cancelled', 'state_version', v_call.state_version)
    );

  return jsonb_build_object('ok', true, 'call', public.format_call_session_json(v_call, v_user_id));
end;
$$;

-- 20. Transition Connecting / Connected / Reconnecting / End
create or replace function public.transition_voice_call_state(
  p_session_token text,
  p_call_id uuid,
  p_next_state text,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_call public.call_sessions%rowtype;
  v_target text := upper(btrim(coalesce(p_next_state, '')));
  v_other_id uuid;
  v_event_name text;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  if v_target not in ('CONNECTING', 'ACTIVE', 'RECONNECTING', 'FAILED', 'ENDED') then
    return jsonb_build_object('ok', false, 'error', 'INVALID_TARGET_STATE');
  end if;

  select * into v_call from public.call_sessions where id = p_call_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'CALL_NOT_FOUND');
  end if;

  if v_call.caller_id <> v_user_id and v_call.receiver_id <> v_user_id then
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;

  -- Terminal states cannot be reopened
  if v_call.state in ('DECLINED', 'CANCELLED', 'MISSED', 'BUSY', 'FAILED', 'ENDED') then
    if v_target in ('FAILED', 'ENDED') then
      return jsonb_build_object('ok', true, 'idempotent', true, 'call', public.format_call_session_json(v_call, v_user_id));
    end if;
    return jsonb_build_object('ok', false, 'error', 'TERMINAL_STATE', 'state', v_call.state);
  end if;

  if v_target = 'CONNECTING' and v_call.state not in ('ACCEPTED', 'CONNECTING') then
    return jsonb_build_object('ok', false, 'error', 'INVALID_TRANSITION', 'state', v_call.state);
  end if;

  if v_target = 'ACTIVE' and v_call.state not in ('ACCEPTED', 'CONNECTING', 'RECONNECTING', 'ACTIVE') then
    return jsonb_build_object('ok', false, 'error', 'INVALID_TRANSITION', 'state', v_call.state);
  end if;

  if v_target = 'RECONNECTING' and v_call.state not in ('CONNECTING', 'ACTIVE', 'RECONNECTING') then
    return jsonb_build_object('ok', false, 'error', 'INVALID_TRANSITION', 'state', v_call.state);
  end if;

  if v_call.state = v_target then
    return jsonb_build_object('ok', true, 'idempotent', true, 'call', public.format_call_session_json(v_call, v_user_id));
  end if;

  update public.call_sessions
  set state = v_target,
      state_version = state_version + 1,
      connected_at = case when v_target = 'ACTIVE' then coalesce(connected_at, now()) else connected_at end,
      ended_at = case when v_target in ('ENDED', 'FAILED') then now() else ended_at end,
      ended_by = case when v_target in ('ENDED', 'FAILED') then v_user_id else ended_by end,
      end_reason = case when v_target in ('ENDED', 'FAILED') then coalesce(nullif(btrim(p_reason), ''), lower(v_target)) else end_reason end,
      caller_speaking = case when v_target in ('ENDED', 'FAILED') then false else caller_speaking end,
      receiver_speaking = case when v_target in ('ENDED', 'FAILED') then false else receiver_speaking end
  where id = p_call_id
  returning * into v_call;

  v_event_name := case v_target
    when 'CONNECTING' then 'call.connecting'
    when 'ACTIVE' then 'call.connected'
    when 'RECONNECTING' then 'call.reconnecting'
    when 'FAILED' then 'call.failed'
    else 'call.ended'
  end;

  insert into public.call_events (call_id, event_type, event_version, actor_id, metadata)
  values (v_call.id, v_event_name, v_call.state_version, v_user_id, jsonb_build_object('reason', p_reason));

  if v_target in ('ENDED', 'FAILED') then
    perform public.finalize_call_history_internal(v_call);
  end if;

  v_other_id := case when v_call.caller_id = v_user_id then v_call.receiver_id else v_call.caller_id end;

  insert into public.event_outbox (topic, event_type, payload)
  values
    (
      'call_session:' || v_call.id::text,
      v_event_name,
      jsonb_build_object('call', public.format_call_session_json(v_call, null), 'state_version', v_call.state_version)
    ),
    (
      'call_user:' || v_other_id::text,
      v_event_name,
      jsonb_build_object('call', public.format_call_session_json(v_call, v_other_id), 'state_version', v_call.state_version)
    );

  if v_target in ('ENDED', 'FAILED') then
    insert into public.event_outbox (topic, event_type, payload)
    values (
      'call_user:' || v_call.receiver_id::text,
      'call.notification.dismiss',
      jsonb_build_object('call_id', v_call.id, 'reason', lower(v_target), 'state_version', v_call.state_version)
    );
  end if;

  return jsonb_build_object('ok', true, 'call', public.format_call_session_json(v_call, v_user_id));
end;
$$;

-- 21. Media mute/speaking state update
create or replace function public.update_voice_call_media_state(
  p_session_token text,
  p_call_id uuid,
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
  v_call public.call_sessions%rowtype;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  select * into v_call from public.call_sessions where id = p_call_id;
  if not found or (v_call.caller_id <> v_user_id and v_call.receiver_id <> v_user_id) then
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;

  if v_call.caller_id = v_user_id then
    update public.call_sessions
    set caller_muted = coalesce(p_is_muted, false),
        caller_speaking = case when coalesce(p_is_muted, false) then false else coalesce(p_is_speaking, false) end
    where id = p_call_id;
  else
    update public.call_sessions
    set receiver_muted = coalesce(p_is_muted, false),
        receiver_speaking = case when coalesce(p_is_muted, false) then false else coalesce(p_is_speaking, false) end
    where id = p_call_id;
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

-- 22. Query active call / single call / call history
create or replace function public.get_my_voice_call_state(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_incoming public.call_sessions%rowtype;
  v_outgoing public.call_sessions%rowtype;
  v_active public.call_sessions%rowtype;
  v_in_json jsonb := 'null'::jsonb;
  v_out_json jsonb := 'null'::jsonb;
  v_act_json jsonb := 'null'::jsonb;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  perform public.expire_overdue_voice_calls_internal();

  select * into v_incoming
  from public.call_sessions
  where receiver_id = v_user_id and state in ('INITIATED', 'RINGING')
  order by created_at desc
  limit 1;
  if found then
    v_in_json := public.format_call_session_json(v_incoming, v_user_id);
  end if;

  select * into v_outgoing
  from public.call_sessions
  where caller_id = v_user_id and state in ('INITIATED', 'RINGING')
  order by created_at desc
  limit 1;
  if found then
    v_out_json := public.format_call_session_json(v_outgoing, v_user_id);
  end if;

  select * into v_active
  from public.call_sessions
  where (caller_id = v_user_id or receiver_id = v_user_id)
    and state in ('ACCEPTED', 'CONNECTING', 'ACTIVE', 'RECONNECTING')
  order by created_at desc
  limit 1;
  if found then
    v_act_json := public.format_call_session_json(v_active, v_user_id);
  end if;

  return jsonb_build_object(
    'ok', true,
    'incoming_call', v_in_json,
    'outgoing_call', v_out_json,
    'active_call', v_act_json
  );
end;
$$;

create or replace function public.get_voice_call_by_id(p_session_token text, p_call_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_call public.call_sessions%rowtype;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  perform public.expire_overdue_voice_calls_internal();

  select * into v_call from public.call_sessions where id = p_call_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'CALL_NOT_FOUND');
  end if;

  if v_call.caller_id <> v_user_id and v_call.receiver_id <> v_user_id then
    return jsonb_build_object('ok', false, 'error', 'FORBIDDEN');
  end if;

  return jsonb_build_object('ok', true, 'call', public.format_call_session_json(v_call, v_user_id));
end;
$$;

create or replace function public.get_voice_call_history(
  p_session_token text,
  p_filter text default 'all',
  p_limit integer default 30,
  p_offset integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_filter text := lower(btrim(coalesce(p_filter, 'all')));
  v_lim integer := greatest(1, least(100, coalesce(p_limit, 30)));
  v_off integer := greatest(0, coalesce(p_offset, 0));
  v_rows jsonb;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED', 'items', '[]'::jsonb);
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', h.id,
        'callId', h.call_id,
        'peerId', p.id,
        'peerName', coalesce(p.full_name, p.username, 'Handover Member'),
        'peerUsername', coalesce(p.username, ''),
        'peerAvatar', coalesce(p.avatar_url, ''),
        'direction', h.direction,
        'outcome', h.outcome,
        'originType', h.origin_type,
        'durationSeconds', h.duration_seconds,
        'createdAt', h.created_at
      )
      order by h.created_at desc
    ),
    '[]'::jsonb
  )
  into v_rows
  from (
    select *
    from public.call_history ch
    where ch.user_id = v_user_id
      and (
        v_filter <> 'missed'
        or ch.outcome in ('missed', 'busy', 'failed')
      )
    order by ch.created_at desc
    limit v_lim offset v_off
  ) h
  join public.profiles p on p.id = h.peer_id;

  return jsonb_build_object('ok', true, 'items', v_rows);
end;
$$;

-- 23. Integrate call_history directly into personal chat timeline and thread previews
create or replace function public.format_call_timeline_label(
  p_direction text,
  p_outcome text,
  p_duration_seconds integer
)
returns text
language plpgsql
immutable
as $$
declare
  v_mins integer := greatest(0, coalesce(p_duration_seconds, 0)) / 60;
  v_secs integer := greatest(0, coalesce(p_duration_seconds, 0)) % 60;
  v_dur text := lpad(v_mins::text, 2, '0') || ':' || lpad(v_secs::text, 2, '0');
begin
  if p_outcome = 'completed' then
    if p_direction = 'outgoing' then
      return 'Outgoing voice call — ' || v_dur;
    else
      return 'Incoming voice call — ' || v_dur;
    end if;
  elsif p_outcome = 'missed' then
    return case when p_direction = 'outgoing' then 'No answer' else 'Missed voice call' end;
  elsif p_outcome = 'declined' then
    return 'Declined voice call';
  elsif p_outcome = 'cancelled' then
    return 'Cancelled voice call';
  elsif p_outcome = 'busy' then
    return 'User busy';
  else
    return 'Call failed';
  end if;
end;
$$;

create or replace function public.get_direct_messages(p_session_token text, p_peer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_me uuid;
  v_peer public.profiles%rowtype;
  v_msgs jsonb;
begin
  v_me := public.verify_session_token(p_session_token);
  if v_me is null or p_peer_id is null then
    return jsonb_build_object('ok', false, 'messages', '[]'::jsonb);
  end if;

  SELECT * INTO v_peer FROM public.profiles WHERE id = p_peer_id;
  if not found then
    return jsonb_build_object('ok', false, 'messages', '[]'::jsonb);
  end if;

  perform set_config('handover.trusted_rpc', '1', true);

  with combined as (
    select
      m.id,
      'message'::text as kind,
      case when m.sender_id = v_me then 'me' else 'them' end as msg_from,
      m.body as msg_text,
      m.created_at,
      null::uuid as call_id,
      null::text as direction,
      null::text as outcome,
      null::integer as duration_seconds
    from public.direct_messages m
    where (m.sender_id = v_me and m.recipient_id = p_peer_id)
       or (m.sender_id = p_peer_id and m.recipient_id = v_me)

    union all

    select
      h.id,
      'call'::text as kind,
      case when h.direction = 'outgoing' then 'me' else 'them' end as msg_from,
      public.format_call_timeline_label(h.direction, h.outcome, h.duration_seconds) as msg_text,
      h.created_at,
      h.call_id,
      h.direction,
      h.outcome,
      h.duration_seconds
    from public.call_history h
    where h.user_id = v_me
      and h.peer_id = p_peer_id
      and h.origin_type = 'CHAT'
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'kind', c.kind,
        'from', c.msg_from,
        'text', c.msg_text,
        'createdAt', c.created_at,
        'callId', c.call_id,
        'direction', c.direction,
        'outcome', c.outcome,
        'durationSeconds', c.duration_seconds
      )
      order by c.created_at asc
    ),
    '[]'::jsonb
  )
  into v_msgs
  from combined c;

  return jsonb_build_object(
    'ok', true,
    'peer', jsonb_build_object(
      'id', v_peer.id,
      'shortName', split_part(coalesce(v_peer.full_name, v_peer.username, 'Member'), ' ', 1),
      'name', coalesce(v_peer.full_name, v_peer.username, 'Handover Member'),
      'username', v_peer.username,
      'avatar', coalesce(v_peer.avatar_url, '')
    ),
    'messages', v_msgs
  );
end;
$$;

create or replace function public.get_my_direct_threads(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_me uuid;
  v_rows jsonb;
begin
  v_me := public.verify_session_token(p_session_token);
  if v_me is null then
    return '[]'::jsonb;
  end if;

  perform set_config('handover.trusted_rpc', '1', true);

  with combined as (
    select
      case when m.sender_id = v_me then m.recipient_id else m.sender_id end as peer_id,
      m.id as item_id,
      m.sender_id as last_sender_id,
      m.body as preview_text,
      m.created_at as last_at
    from public.direct_messages m
    where m.sender_id = v_me or m.recipient_id = v_me

    union all

    select
      h.peer_id,
      h.id as item_id,
      case when h.direction = 'outgoing' then v_me else h.peer_id end as last_sender_id,
      public.format_call_timeline_label(h.direction, h.outcome, h.duration_seconds) as preview_text,
      h.created_at as last_at
    from public.call_history h
    where h.user_id = v_me and h.origin_type = 'CHAT'
  ),
  latest as (
    select distinct on (c.peer_id)
      c.peer_id,
      c.item_id as last_id,
      c.last_sender_id,
      c.preview_text as last_body,
      c.last_at
    from combined c
    order by c.peer_id, c.last_at desc
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'shortName', split_part(coalesce(p.full_name, p.username, 'Member'), ' ', 1),
        'name', coalesce(p.full_name, p.username, 'Handover Member'),
        'username', p.username,
        'avatar', coalesce(p.avatar_url, ''),
        'preview', l.last_body,
        'lastAt', l.last_at,
        'lastMessageId', l.last_id,
        'lastSenderId', l.last_sender_id
      )
      order by l.last_at DESC
    ),
    '[]'::jsonb
  )
  into v_rows
  from latest l
  join public.profiles p on p.id = l.peer_id;

  return v_rows;
end;
$$;

-- Enforce user blocks on send_direct_message as well
create or replace function public.send_direct_message(p_session_token text, p_recipient_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_me uuid;
  v_clean_body text := btrim(coalesce(p_body, ''));
  v_msg public.direct_messages%rowtype;
begin
  v_me := public.verify_session_token(p_session_token);
  if v_me is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  if p_recipient_id is null or p_recipient_id = v_me or v_clean_body = '' then
    return jsonb_build_object('ok', false, 'error', 'INVALID_MESSAGE');
  end if;

  if public.is_either_user_blocked(v_me, p_recipient_id) then
    return jsonb_build_object('ok', false, 'error', 'USER_BLOCKED');
  end if;

  perform set_config('handover.trusted_rpc', '1', true);

  insert into public.direct_messages (sender_id, recipient_id, body)
  values (v_me, p_recipient_id, v_clean_body)
  returning * into v_msg;

  return jsonb_build_object(
    'ok', true,
    'message', jsonb_build_object(
      'id', v_msg.id,
      'kind', 'message',
      'from', 'me',
      'text', v_msg.body,
      'createdAt', v_msg.created_at
    )
  );
end;
$$;
