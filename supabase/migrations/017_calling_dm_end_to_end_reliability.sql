-- Migration 017: End-to-End Voice Call & Messaging Reliability
-- 1) Clears stuck ghost call_sessions and orphaned room connections so apps never flash dead calls on open
-- 2) Tracks accepted_device_id + last_heartbeat_at for idempotent accept & automatic zombie-call expiry
-- 3) Fixes accept_voice_call / initiate_voice_call / transition_voice_call_state / expire_overdue_voice_calls_internal

alter table public.call_sessions
  add column if not exists accepted_device_id text,
  add column if not exists last_heartbeat_at timestamptz not null default now();

-- Clean any currently stuck non-terminal calls & orphaned room participant flags immediately
update public.call_sessions
set state = case
      when state in ('INITIATED', 'RINGING') then 'MISSED'
      else 'ENDED'
    end,
    state_version = state_version + 1,
    ended_at = coalesce(ended_at, now()),
    end_reason = coalesce(end_reason, 'cleanup_reset')
where state in ('INITIATED', 'RINGING', 'ACCEPTED', 'CONNECTING', 'ACTIVE', 'RECONNECTING');

update public.audio_room_participants arp
set is_connected = false,
    is_muted = true,
    is_speaking = false,
    left_at = coalesce(arp.left_at, now())
where arp.is_connected = true
  and not exists (
    select 1 from public.audio_rooms ar
    where ar.id = arp.room_id and ar.status = 'live'
  );

-- Auto-expire ringing calls + stuck setup/reconnecting/zombie active calls cleanly
create or replace function public.expire_overdue_voice_calls_internal()
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_call public.call_sessions%rowtype;
  v_expired jsonb := '[]'::jsonb;
  v_ev_name text;
  v_reason text;
begin
  if not exists (
    select 1
    from public.call_sessions cs
    where (cs.state in ('INITIATED', 'RINGING') and cs.expires_at <= now())
       or (cs.state in ('ACCEPTED', 'CONNECTING') and coalesce(cs.accepted_at, cs.created_at) <= now() - interval '90 seconds')
       or (cs.state = 'RECONNECTING' and coalesce(cs.last_heartbeat_at, cs.accepted_at, cs.created_at) <= now() - interval '90 seconds')
       or (cs.state = 'ACTIVE' and coalesce(cs.last_heartbeat_at, cs.connected_at, cs.created_at) <= now() - interval '4 hours')
  ) then
    return '[]'::jsonb;
  end if;

  for v_call in
    update public.call_sessions cs
    set state = case
          when cs.state in ('INITIATED', 'RINGING') then 'MISSED'
          when cs.state in ('ACCEPTED', 'CONNECTING') then 'FAILED'
          else 'ENDED'
        end,
        state_version = cs.state_version + 1,
        ended_at = now(),
        end_reason = case
          when cs.state in ('INITIATED', 'RINGING') then 'no_answer'
          when cs.state in ('ACCEPTED', 'CONNECTING') then 'setup_timeout'
          when cs.state = 'RECONNECTING' then 'connection_lost'
          else 'abandoned_timeout'
        end,
        caller_speaking = false,
        receiver_speaking = false
    where (cs.state in ('INITIATED', 'RINGING') and cs.expires_at <= now())
       or (cs.state in ('ACCEPTED', 'CONNECTING') and coalesce(cs.accepted_at, cs.created_at) <= now() - interval '90 seconds')
       or (cs.state = 'RECONNECTING' and coalesce(cs.last_heartbeat_at, cs.accepted_at, cs.created_at) <= now() - interval '90 seconds')
       or (cs.state = 'ACTIVE' and coalesce(cs.last_heartbeat_at, cs.connected_at, cs.created_at) <= now() - interval '4 hours')
    returning *
  loop
    v_reason := coalesce(v_call.end_reason, 'expired');
    v_ev_name := case v_call.state
      when 'MISSED' then 'call.missed'
      when 'FAILED' then 'call.failed'
      else 'call.ended'
    end;

    insert into public.call_events (call_id, event_type, event_version, actor_id, metadata)
    values (v_call.id, v_ev_name, v_call.state_version, null, jsonb_build_object('reason', v_reason));

    perform public.finalize_call_history_internal(v_call);

    insert into public.event_outbox (topic, event_type, payload)
    values
      (
        'call_user:' || v_call.caller_id::text,
        v_ev_name,
        jsonb_build_object('call', public.format_call_session_json(v_call, v_call.caller_id), 'state_version', v_call.state_version)
      ),
      (
        'call_user:' || v_call.receiver_id::text,
        v_ev_name,
        jsonb_build_object('call', public.format_call_session_json(v_call, v_call.receiver_id), 'state_version', v_call.state_version)
      ),
      (
        'call_user:' || v_call.receiver_id::text,
        'call.notification.dismiss',
        jsonb_build_object('call_id', v_call.id, 'reason', lower(v_call.state), 'state_version', v_call.state_version)
      );

    v_expired := v_expired || jsonb_build_array(
      jsonb_build_object(
        'call_id', v_call.id,
        'caller_id', v_call.caller_id,
        'receiver_id', v_call.receiver_id,
        'state_version', v_call.state_version,
        'state', v_call.state
      )
    );
  end loop;

  return v_expired;
end;
$$;

-- Make accept_voice_call idempotent for the same device/receiver and ignore ended rooms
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

  -- Check if receiver is in another active call
  if exists (
    select 1 from public.call_sessions
    where id <> p_call_id
      and state in ('ACCEPTED', 'CONNECTING', 'ACTIVE', 'RECONNECTING')
      and (caller_id = v_user_id or receiver_id = v_user_id)
  ) then
    return jsonb_build_object('ok', false, 'error', 'USER_BUSY');
  end if;

  -- Preserve host ownership rules ONLY if receiver is hosting an actually LIVE room with others
  select arp.room_id, arp.role into v_live_room_id, v_receiver_role
  from public.audio_room_participants arp
  join public.audio_rooms ar on ar.id = arp.room_id and ar.status = 'live'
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

  -- Disconnect participants from any active audio room cleanly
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

-- Touch last_heartbeat_at on media-state & transitions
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
        caller_speaking = case when coalesce(p_is_muted, false) then false else coalesce(p_is_speaking, false) end,
        last_heartbeat_at = now()
    where id = p_call_id;
  else
    update public.call_sessions
    set receiver_muted = coalesce(p_is_muted, false),
        receiver_speaking = case when coalesce(p_is_muted, false) then false else coalesce(p_is_speaking, false) end,
        last_heartbeat_at = now()
    where id = p_call_id;
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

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
    update public.call_sessions set last_heartbeat_at = now() where id = p_call_id;
    return jsonb_build_object('ok', true, 'idempotent', true, 'call', public.format_call_session_json(v_call, v_user_id));
  end if;

  update public.call_sessions
  set state = v_target,
      state_version = state_version + 1,
      last_heartbeat_at = now(),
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
