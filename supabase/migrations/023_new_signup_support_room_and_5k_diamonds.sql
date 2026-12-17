-- Migration 023: New signups start with 5,000 Diamonds + direct Official Support Room entry RPC
-- Note: Existing users who received 10,000 Diamonds in Migration 022 keep their 10,000 balance.

alter table public.profiles
  alter column diamonds set default 5000;

drop function if exists public.register_user_session(text, text, text, text, text, text, text, boolean, text, text, text, text[], text);
create or replace function public.register_user_session(
  p_full_name text,
  p_username text,
  p_password text,
  p_avatar_url text default null,
  p_role text default 'creator',
  p_company_name text default null,
  p_company_logo_url text default null,
  p_has_website boolean default null,
  p_website_url text default null,
  p_company_pitch text default null,
  p_sector text default null,
  p_content_types text[] default '{}',
  p_instagram_handle text default null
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
  diamonds integer,
  session_token text
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_clean_username text := lower(trim(coalesce(p_username, '')));
  v_profile_id uuid;
  v_session_token text;
begin
  if length(v_clean_username) < 3 or v_clean_username !~ '^[a-z0-9_]{3,20}$' then
    raise exception 'INVALID_USERNAME';
  end if;

  if length(coalesce(p_password, '')) < 6 then
    raise exception 'WEAK_PASSWORD';
  end if;

  if not public.is_username_available(v_clean_username) then
    raise exception 'USERNAME_TAKEN' using errcode = '23505';
  end if;

  perform set_config('handover.trusted_rpc', '1', true);

  insert into public.profiles (
    full_name, username, avatar_url, role, company_name, company_logo_url,
    has_website, website_url, company_pitch, sector, content_types, instagram_handle, onboarding_completed, diamonds
  )
  values (
    trim(p_full_name), v_clean_username, p_avatar_url, p_role, p_company_name, p_company_logo_url,
    p_has_website, p_website_url, p_company_pitch, p_sector, coalesce(p_content_types, '{}'), p_instagram_handle, true, 5000
  )
  returning public.profiles.id into v_profile_id;

  insert into public.profile_credentials (profile_id, password_hash)
  values (v_profile_id, crypt(p_password, gen_salt('bf')));

  v_session_token := public.issue_session_token(v_profile_id);

  return query
  select
    pr.id, pr.full_name, pr.username, pr.avatar_url, pr.bio, pr.role,
    pr.company_name, pr.company_logo_url, pr.has_website, pr.website_url,
    pr.company_pitch, pr.sector, pr.content_types, pr.instagram_handle,
    pr.onboarding_completed, coalesce(pr.diamonds, 5000)::integer, v_session_token
  from public.profiles pr
  where pr.id = v_profile_id;
end;
$$;

create or replace function public.join_official_support_room(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_perm_id uuid;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select id into v_perm_id
  from public.audio_rooms
  where is_permanent = true
  order by created_at asc
  limit 1;

  if v_perm_id is null then
    raise exception 'SUPPORT_ROOM_NOT_FOUND';
  end if;

  return public.join_audio_room(p_session_token, v_perm_id);
end;
$$;

grant execute on function public.register_user_session(text, text, text, text, text, text, text, boolean, text, text, text, text[], text) to anon, authenticated;
grant execute on function public.join_official_support_room(text) to anon, authenticated;
