-- 043_fix_tag_revoke_and_sync.sql
-- Ensure admin_revoke_user_tag permanently hides/revokes even auto-earned tags
-- until an admin explicitly re-grants them.

alter table public.user_tags
  add column if not exists is_revoked boolean not null default false;

create or replace function public.sync_and_get_user_tags(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_prof public.profiles%rowtype;
  v_followers bigint := 0;
  v_rooms_hosted bigint := 0;
  v_content_count bigint := 0;
  v_daily_claims bigint := 0;
  v_result jsonb := '[]'::jsonb;
begin
  if p_user_id is null then
    return '[]'::jsonb;
  end if;

  select * into v_prof from public.profiles where id = p_user_id;
  if not found then
    return '[]'::jsonb;
  end if;

  -- Remove expired tags automatically (keep admin-revoked markers)
  delete from public.user_tags
  where user_id = p_user_id
    and not coalesce(is_revoked, false)
    and expires_at is not null
    and expires_at <= now();

  select count(*)::bigint into v_followers
  from public.follows
  where following_id = p_user_id;

  select count(*)::bigint into v_rooms_hosted
  from public.audio_rooms
  where host_id = p_user_id;

  select (
    (select count(*) from public.posts where author_id = p_user_id and coalesce(is_deleted, false) = false) +
    (select count(*) from public.overs where author_id = p_user_id)
  )::bigint into v_content_count;

  select count(*)::bigint into v_daily_claims
  from public.daily_diamond_claims
  where profile_id = p_user_id;

  -- Rolling 7-day grant/renewal for every non-official tag whose minimum requirement is currently met
  insert into public.user_tags (
    user_id, tag_id, is_official_grant, granted_by, is_revoked, last_qualified_at, expires_at
  )
  select
    p_user_id,
    tc.id,
    false,
    'protocol',
    false,
    now(),
    now() + interval '7 days'
  from public.tag_catalog tc
  where tc.is_official_only = false
    and (
      (tc.req_type = 'gifting_xp' and coalesce(v_prof.gifting_xp, 0) >= tc.req_threshold)
      or (tc.req_type = 'gift_sent' and coalesce(v_prof.gift_diamonds_sent, 0) >= tc.req_threshold)
      or (tc.req_type = 'gift_recv' and coalesce(v_prof.gift_diamonds_received, 0) >= tc.req_threshold)
      or (tc.req_type = 'followers' and v_followers >= tc.req_threshold)
      or (tc.req_type = 'rooms_hosted' and v_rooms_hosted >= tc.req_threshold)
      or (tc.req_type = 'content_count' and v_content_count >= tc.req_threshold)
      or (tc.req_type = 'daily_claims' and v_daily_claims >= tc.req_threshold)
    )
  on conflict (user_id, tag_id) do update
  set
    last_qualified_at = now(),
    expires_at = case
      when public.user_tags.is_official_grant and public.user_tags.expires_at is null then null
      else now() + interval '7 days'
    end
  where not coalesce(public.user_tags.is_revoked, false);

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', tc.id,
        'slug', tc.slug,
        'name', tc.name,
        'category', tc.category,
        'svg_url', tc.svg_url,
        'is_official_only', tc.is_official_only,
        'is_official_grant', ut.is_official_grant,
        'req_label', tc.req_label,
        'last_qualified_at', ut.last_qualified_at,
        'expires_at', ut.expires_at
      )
      order by ut.is_official_grant desc, tc.sort_order asc
    ),
    '[]'::jsonb
  )
  into v_result
  from public.user_tags ut
  join public.tag_catalog tc on tc.id = ut.tag_id
  where ut.user_id = p_user_id
    and not coalesce(ut.is_revoked, false)
    and (ut.expires_at is null or ut.expires_at > now());

  return v_result;
end;
$$;

grant execute on function public.sync_and_get_user_tags(uuid) to anon, authenticated;

create or replace function public.admin_grant_user_tag(
  p_target_user_id uuid,
  p_tag_id text,
  p_days integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_expires timestamptz := null;
begin
  if p_target_user_id is null or nullif(trim(coalesce(p_tag_id, '')), '') is null then
    raise exception 'INVALID_ARGS';
  end if;

  if p_days is not null and p_days > 0 then
    v_expires := now() + make_interval(days => p_days);
  end if;

  insert into public.user_tags (
    user_id, tag_id, is_official_grant, granted_by, is_revoked, last_qualified_at, expires_at
  )
  values (
    p_target_user_id, trim(p_tag_id), true, 'rajpanel', false, now(), v_expires
  )
  on conflict (user_id, tag_id) do update
  set
    is_official_grant = true,
    granted_by = 'rajpanel',
    is_revoked = false,
    last_qualified_at = now(),
    expires_at = v_expires;

  return public.sync_and_get_user_tags(p_target_user_id);
end;
$$;

create or replace function public.admin_revoke_user_tag(
  p_target_user_id uuid,
  p_tag_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  insert into public.user_tags (
    user_id, tag_id, is_official_grant, granted_by, is_revoked, last_qualified_at, expires_at
  )
  values (
    p_target_user_id, trim(p_tag_id), false, 'rajpanel_revoked', true, now(), null
  )
  on conflict (user_id, tag_id) do update
  set
    is_official_grant = false,
    granted_by = 'rajpanel_revoked',
    is_revoked = true,
    expires_at = null;

  return public.sync_and_get_user_tags(p_target_user_id);
end;
$$;
