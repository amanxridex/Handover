-- 045_chat_avatar_frames.sql
-- Include equippedFrameId in get_my_direct_threads and get_direct_messages peer payloads

CREATE OR REPLACE FUNCTION public.get_my_direct_threads(p_session_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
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
    (
      select
        m.recipient_id as peer_id,
        m.id as item_id,
        m.sender_id as last_sender_id,
        m.body as preview_text,
        m.created_at as last_at
      from public.direct_messages m
      where m.sender_id = v_me
      order by m.created_at desc
      limit 200
    )

    union all

    (
      select
        m.sender_id as peer_id,
        m.id as item_id,
        m.sender_id as last_sender_id,
        m.body as preview_text,
        m.created_at as last_at
      from public.direct_messages m
      where m.recipient_id = v_me
      order by m.created_at desc
      limit 200
    )

    union all

    (
      select
        h.peer_id,
        h.id as item_id,
        case when h.direction = 'outgoing' then v_me else h.peer_id end as last_sender_id,
        public.format_call_timeline_label(h.direction, h.outcome, h.duration_seconds) as preview_text,
        h.created_at as last_at
      from public.call_history h
      where h.user_id = v_me and h.origin_type = 'CHAT'
      order by h.created_at desc
      limit 100
    )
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
        'avatar', coalesce(public.compact_media_ref(p.avatar_url, p.id, 'avatar'), ''),
        'equippedFrameId', coalesce(p.equipped_frame_id, ''),
        'preview', l.last_body,
        'lastAt', l.last_at,
        'lastMessageId', l.last_id,
        'lastSenderId', l.last_sender_id
      )
      order by l.last_at desc
    ),
    '[]'::jsonb
  )
  into v_rows
  from latest l
  join public.profiles p on p.id = l.peer_id;

  return v_rows;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_direct_messages(p_session_token text, p_peer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_me uuid;
  v_peer public.profiles%rowtype;
  v_msgs jsonb;
begin
  v_me := public.verify_session_token(p_session_token);
  if v_me is null or p_peer_id is null then
    return jsonb_build_object('ok', false, 'messages', '[]'::jsonb);
  end if;

  select * into v_peer from public.profiles where id = p_peer_id;
  if not found then
    return jsonb_build_object('ok', false, 'messages', '[]'::jsonb);
  end if;

  perform set_config('handover.trusted_rpc', '1', true);

  with combined as (
    (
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
      where m.sender_id = v_me and m.recipient_id = p_peer_id
      order by m.created_at desc
      limit 100
    )

    union all

    (
      select
        m.id,
        'message'::text as kind,
        'them'::text as msg_from,
        m.body as msg_text,
        m.created_at,
        null::uuid as call_id,
        null::text as direction,
        null::text as outcome,
        null::integer as duration_seconds
      from public.direct_messages m
      where m.sender_id = p_peer_id and m.recipient_id = v_me
      order by m.created_at desc
      limit 100
    )

    union all

    (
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
      order by h.created_at desc
      limit 50
    )
  ),
  recent as (
    select *
    from combined
    order by created_at desc
    limit 100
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
  from recent c;

  return jsonb_build_object(
    'ok', true,
    'peer', jsonb_build_object(
      'id', v_peer.id,
      'shortName', split_part(coalesce(v_peer.full_name, v_peer.username, 'Member'), ' ', 1),
      'name', coalesce(v_peer.full_name, v_peer.username, 'Handover Member'),
      'username', v_peer.username,
      'avatar', coalesce(public.compact_media_ref(v_peer.avatar_url, v_peer.id, 'avatar'), ''),
      'equippedFrameId', coalesce(v_peer.equipped_frame_id, '')
    ),
    'messages', v_msgs
  );
end;
$function$;
