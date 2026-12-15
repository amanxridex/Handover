-- Migration 016: Close all currently live rooms and auto-end rooms when the host or last participant leaves

update public.audio_rooms
set status = 'ended',
    ended_at = coalesce(ended_at, now())
where status = 'live';

update public.audio_room_participants
set is_connected = false,
    is_muted = true,
    is_speaking = false,
    left_at = coalesce(left_at, now())
where is_connected = true;

update public.audio_room_join_requests
set status = 'cancelled',
    resolved_at = coalesce(resolved_at, now())
where status = 'pending';

update public.audio_room_speaker_requests
set status = 'cancelled',
    resolved_at = coalesce(resolved_at, now())
where status = 'pending';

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
    where id = p_room_id and status = 'live';

    update public.audio_room_join_requests
    set status = 'cancelled', resolved_at = now()
    where room_id = p_room_id and status = 'pending';
  end if;

  return jsonb_build_object('ok', true, 'remaining', v_remaining);
end;
$$;
