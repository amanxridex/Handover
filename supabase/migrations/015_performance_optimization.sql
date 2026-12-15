-- Migration 015: Performance Optimization
-- 1. Missing B-tree, partial & trigram indexes for feeds, likes, follows, profiles, rooms & chats
-- 2. compact_media_ref() helper to stop shipping multi-MB base64 blobs in RPC responses
-- 3. Slim RPCs (get_feed_posts_slim, get_overs_feed_slim, get_post_comment_counts)
-- 4. Short-circuit polling expiry helpers & clean redundant denormalized author avatar copies

create extension if not exists pg_trgm;

-- =============================================================================
-- 1. Missing & partial indexes
-- =============================================================================

create index if not exists idx_posts_live_created
  on public.posts (created_at desc)
  where is_deleted = false;

create index if not exists idx_posts_live_author_created
  on public.posts (author_id, created_at desc)
  where is_deleted = false;

create index if not exists idx_profiles_role_onboarded_created
  on public.profiles (role, created_at desc)
  where onboarding_completed = true;

create index if not exists idx_profiles_full_name_trgm
  on public.profiles using gin (lower(full_name) gin_trgm_ops);

create index if not exists idx_profiles_username_trgm
  on public.profiles using gin (lower(username) gin_trgm_ops);

create index if not exists idx_profiles_company_name_trgm
  on public.profiles using gin (lower(coalesce(company_name, '')) gin_trgm_ops);

create index if not exists idx_follows_following
  on public.follows (following_id, follower_id);

create index if not exists idx_post_likes_actor_post
  on public.post_likes (actor_key, post_key);

create index if not exists idx_comment_likes_actor_comment
  on public.comment_likes (actor_key, comment_id);

create index if not exists idx_over_likes_actor_over
  on public.over_likes (actor_key, over_id);

create index if not exists idx_overs_author_created
  on public.overs (author_id, created_at desc);

create index if not exists idx_audio_rooms_name_trgm
  on public.audio_rooms using gin (lower(name) gin_trgm_ops);

create index if not exists idx_private_call_requests_expiring
  on public.private_call_requests (expires_at)
  where status = 'pending';

-- Conditional indexes for tables managed outside the base migration sequence
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'brand_deals' and column_name = 'is_active'
  ) and exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'brand_deals' and column_name = 'sort_order'
  ) then
    create index if not exists idx_brand_deals_active_order
      on public.brand_deals (is_active, created_at desc, sort_order asc);
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'brand_deals' and column_name = 'creator_profile_id'
  ) then
    create index if not exists idx_brand_deals_creator
      on public.brand_deals (creator_profile_id, created_at desc);
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'brand_deal_applications' and column_name = 'deal_id'
  ) then
    create index if not exists idx_brand_deal_apps_deal
      on public.brand_deal_applications (deal_id);
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'brand_deal_applications' and column_name = 'applicant_id'
  ) then
    create index if not exists idx_brand_deal_apps_applicant
      on public.brand_deal_applications (applicant_id);
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'direct_messages' and column_name = 'sender_id'
  ) and exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'direct_messages' and column_name = 'recipient_id'
  ) and exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'direct_messages' and column_name = 'created_at'
  ) then
    create index if not exists idx_direct_messages_pair_sender
      on public.direct_messages (sender_id, recipient_id, created_at desc);
    create index if not exists idx_direct_messages_pair_recipient
      on public.direct_messages (recipient_id, sender_id, created_at desc);
  end if;
end $$;

-- =============================================================================
-- 2. Media reference compaction helper (replaces large data: URIs with /api/avatar)
-- =============================================================================

create or replace function public.compact_media_ref(
  p_val text,
  p_id uuid,
  p_kind text default 'avatar'
)
returns text
language sql
immutable
as $$
  select case
    when p_val is null or btrim(p_val) = '' then null
    when p_id is not null and p_val like 'data:%' and length(p_val) > 4096 then
      '/api/avatar?id=' || p_id::text || '&kind=' || coalesce(nullif(btrim(p_kind), ''), 'avatar')
    else p_val
  end;
$$;

-- =============================================================================
-- 3. Compact existing RPCs so auth/calls/rooms never push MB-sized blobs
-- =============================================================================

create or replace function public.login_user_session(
  p_username text,
  p_password text
)
returns table (
  id uuid,
  full_name text,
  username text,
  avatar_url text,
  bio text,
  role text,
  company_name text,
  company_logo_url text,
  has_website boolean,
  website_url text,
  company_pitch text,
  sector text,
  content_types text[],
  instagram_handle text,
  onboarding_completed boolean,
  session_token text
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_clean_username text := lower(trim(regexp_replace(coalesce(p_username, ''), '^@+', '')));
  v_profile_id uuid;
  v_session_token text;
begin
  if v_clean_username = '' or coalesce(p_password, '') = '' then
    return;
  end if;

  select pr.id into v_profile_id
  from public.profiles pr
  join public.profile_credentials pc on pc.profile_id = pr.id
  where lower(trim(pr.username)) = v_clean_username
    and pc.password_hash = crypt(p_password, pc.password_hash)
  limit 1;

  if v_profile_id is null then
    return;
  end if;

  v_session_token := public.issue_session_token(v_profile_id);

  return query
  select
    pr.id,
    pr.full_name,
    pr.username,
    public.compact_media_ref(pr.avatar_url, pr.id, 'avatar') as avatar_url,
    pr.bio,
    pr.role,
    pr.company_name,
    public.compact_media_ref(pr.company_logo_url, pr.id, 'logo') as company_logo_url,
    pr.has_website,
    pr.website_url,
    pr.company_pitch,
    pr.sector,
    pr.content_types,
    pr.instagram_handle,
    pr.onboarding_completed,
    v_session_token
  from public.profiles pr
  where pr.id = v_profile_id;
end;
$$;

create or replace function public.validate_session(p_session_token text)
returns table (
  id uuid,
  full_name text,
  username text,
  avatar_url text,
  bio text,
  role text,
  company_name text,
  company_logo_url text,
  has_website boolean,
  website_url text,
  company_pitch text,
  sector text,
  content_types text[],
  instagram_handle text,
  onboarding_completed boolean
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_profile_id uuid;
begin
  v_profile_id := public.verify_session_token(p_session_token);
  if v_profile_id is null then
    return;
  end if;

  return query
  select
    pr.id,
    pr.full_name,
    pr.username,
    public.compact_media_ref(pr.avatar_url, pr.id, 'avatar') as avatar_url,
    pr.bio,
    pr.role,
    pr.company_name,
    public.compact_media_ref(pr.company_logo_url, pr.id, 'logo') as company_logo_url,
    pr.has_website,
    pr.website_url,
    pr.company_pitch,
    pr.sector,
    pr.content_types,
    pr.instagram_handle,
    pr.onboarding_completed
  from public.profiles pr
  where pr.id = v_profile_id and pr.onboarding_completed = true;
end;
$$;

create or replace function public.create_authenticated_post(
  p_session_token text,
  p_headline text,
  p_image_url text default null,
  p_category text default 'Personal'
)
returns table (
  id uuid,
  author_id uuid,
  headline text,
  image_url text,
  likes_count integer,
  created_at timestamptz,
  author_name text,
  author_username text,
  author_avatar_url text,
  author_role text,
  author_company_name text,
  author_company_logo_url text
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_profile_id uuid;
  v_prof public.profiles%rowtype;
  v_post_id uuid;
begin
  v_profile_id := public.verify_session_token(p_session_token);
  if v_profile_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  if length(trim(coalesce(p_headline, ''))) = 0 then
    raise exception 'EMPTY_HEADLINE';
  end if;

  select * into v_prof
  from public.profiles
  where public.profiles.id = v_profile_id
  limit 1;

  if not found then
    raise exception 'PROFILE_NOT_FOUND';
  end if;

  insert into public.posts (
    author_id,
    headline,
    image_url,
    category,
    author_name,
    author_username,
    author_avatar_url,
    author_role,
    author_company_name,
    author_company_logo_url
  )
  values (
    v_prof.id,
    trim(p_headline),
    p_image_url,
    coalesce(nullif(trim(p_category), ''), 'Personal'),
    v_prof.full_name,
    v_prof.username,
    public.compact_media_ref(v_prof.avatar_url, v_prof.id, 'avatar'),
    v_prof.role,
    v_prof.company_name,
    public.compact_media_ref(v_prof.company_logo_url, v_prof.id, 'logo')
  )
  returning public.posts.id into v_post_id;

  return query
  select
    p.id,
    p.author_id,
    p.headline,
    public.compact_media_ref(p.image_url, p.id, 'post') as image_url,
    p.likes_count,
    p.created_at,
    p.author_name,
    p.author_username,
    p.author_avatar_url,
    p.author_role,
    p.author_company_name,
    p.author_company_logo_url
  from public.posts p
  where p.id = v_post_id;
end;
$$;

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
      public.compact_media_ref(p.avatar_url, p.id, 'avatar') as host_avatar,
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
    'avatar_url', public.compact_media_ref(v_prof.avatar_url, v_prof.id, 'avatar'),
    'bio', coalesce(v_prof.bio, v_prof.company_pitch, ''),
    'online', coalesce(v_part.is_connected, false),
    'room_role', coalesce(v_part.role, 'listener'),
    'is_busy', v_busy
  );
end;
$$;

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
    'caller_avatar', coalesce(public.compact_media_ref(v_caller.avatar_url, v_caller.id, 'avatar'), ''),
    'receiver_name', coalesce(v_receiver.full_name, v_receiver.username, 'Handover Member'),
    'receiver_username', coalesce(v_receiver.username, ''),
    'receiver_avatar', coalesce(public.compact_media_ref(v_receiver.avatar_url, v_receiver.id, 'avatar'), ''),
    'origin_room_active', coalesce((select ar.status = 'live' from public.audio_rooms ar where ar.id = p_call.origin_room_id), false)
  );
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
        'peerAvatar', coalesce(public.compact_media_ref(p.avatar_url, p.id, 'avatar'), ''),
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
      where (m.sender_id = v_me and m.recipient_id = p_peer_id)
         or (m.sender_id = p_peer_id and m.recipient_id = v_me)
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
      'avatar', coalesce(public.compact_media_ref(v_peer.avatar_url, v_peer.id, 'avatar'), '')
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
        'avatar', coalesce(public.compact_media_ref(p.avatar_url, p.id, 'avatar'), ''),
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
$$;

-- =============================================================================
-- 4. Short-circuit polling expiry helpers to avoid unnecessary write transactions
-- =============================================================================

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
  if not exists (
    select 1
    from public.private_call_requests pcr
    where pcr.status = 'pending'
      and pcr.expires_at <= now()
  ) then
    return 0;
  end if;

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
  if not exists (
    select 1
    from public.call_sessions cs
    where cs.state in ('INITIATED', 'RINGING')
      and cs.expires_at <= now()
  ) then
    return '[]'::jsonb;
  end if;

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

-- =============================================================================
-- 5. New slim RPCs (home feed, keyset-paginated overs feed, aggregated comment counts)
-- =============================================================================

create or replace function public.get_feed_posts_slim(p_limit integer default 25)
returns table (
  id uuid,
  author_id uuid,
  headline text,
  image_url text,
  likes_count integer,
  created_at timestamptz,
  author_name text,
  author_username text,
  author_avatar_url text,
  author_role text,
  author_company_name text,
  author_company_logo_url text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.id,
    p.author_id,
    p.headline,
    public.compact_media_ref(p.image_url, p.id, 'post') as image_url,
    p.likes_count,
    p.created_at,
    coalesce(pr.full_name, p.author_name) as author_name,
    coalesce(pr.username, p.author_username) as author_username,
    case
      when p.author_id is not null then '/api/avatar?id=' || p.author_id::text || '&kind=avatar'
      else public.compact_media_ref(p.author_avatar_url, null, 'avatar')
    end as author_avatar_url,
    coalesce(pr.role, p.author_role) as author_role,
    coalesce(pr.company_name, p.author_company_name) as author_company_name,
    case
      when coalesce(pr.role, p.author_role) = 'founder' and p.author_id is not null then
        '/api/avatar?id=' || p.author_id::text || '&kind=logo'
      else null
    end as author_company_logo_url
  from public.posts p
  left join public.profiles pr on pr.id = p.author_id
  where p.is_deleted = false
  order by p.created_at desc
  limit greatest(1, least(50, coalesce(p_limit, 25)));
$$;

create or replace function public.get_overs_feed_slim(
  p_limit integer default 15,
  p_before timestamptz default null
)
returns table (
  id uuid,
  author_id uuid,
  author_name text,
  author_username text,
  author_avatar_url text,
  author_role text,
  media_url text,
  media_type text,
  caption text,
  tag text,
  audio_label text,
  duration_seconds numeric,
  likes_count integer,
  comments_count integer,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    o.id,
    o.author_id,
    o.author_name,
    o.author_username,
    case
      when o.author_id is not null then '/api/avatar?id=' || o.author_id::text || '&kind=avatar'
      else public.compact_media_ref(o.author_avatar_url, o.id, 'over')
    end as author_avatar_url,
    o.author_role,
    o.media_url,
    o.media_type,
    o.caption,
    o.tag,
    o.audio_label,
    o.duration_seconds,
    o.likes_count,
    o.comments_count,
    o.created_at
  from public.overs o
  where p_before is null or o.created_at < p_before
  order by o.created_at desc
  limit greatest(1, least(40, coalesce(p_limit, 15)));
$$;

create or replace function public.get_post_comment_counts(p_post_keys text[])
returns table (
  post_key text,
  comments_count integer
)
language sql
stable
security definer
set search_path = public
as $$
  select
    c.post_key,
    count(*)::integer as comments_count
  from public.post_comments c
  where p_post_keys is not null
    and c.post_key = any(p_post_keys)
  group by c.post_key;
$$;

grant execute on function public.compact_media_ref(text, uuid, text) to anon, authenticated;
grant execute on function public.get_feed_posts_slim(integer) to anon, authenticated;
grant execute on function public.get_overs_feed_slim(integer, timestamptz) to anon, authenticated;
grant execute on function public.get_post_comment_counts(text[]) to anon, authenticated;

-- =============================================================================
-- 6. Clean redundant multi-MB base64 author avatars copied onto posts, overs & comments
--    (profiles.avatar_url and profiles.company_logo_url remain untouched so /api/avatar serves them)
-- =============================================================================

update public.overs
set author_avatar_url = null
where author_id is not null
  and author_avatar_url is not null
  and length(author_avatar_url) > 4096
  and author_avatar_url like 'data:%';

update public.posts
set
  author_avatar_url = case
    when author_avatar_url like 'data:%' and length(author_avatar_url) > 4096 then null
    else author_avatar_url
  end,
  author_company_logo_url = case
    when author_company_logo_url like 'data:%' and length(author_company_logo_url) > 4096 then null
    else author_company_logo_url
  end
where author_id is not null
  and (
    (author_avatar_url like 'data:%' and length(author_avatar_url) > 4096)
    or (author_company_logo_url like 'data:%' and length(author_company_logo_url) > 4096)
  );

update public.post_comments
set
  author_avatar_url = case
    when author_avatar_url like 'data:%' and length(author_avatar_url) > 4096 then null
    else author_avatar_url
  end,
  author_company_logo_url = case
    when author_company_logo_url like 'data:%' and length(author_company_logo_url) > 4096 then null
    else author_company_logo_url
  end
where author_id is not null
  and (
    (author_avatar_url like 'data:%' and length(author_avatar_url) > 4096)
    or (author_company_logo_url like 'data:%' and length(author_company_logo_url) > 4096)
  );
