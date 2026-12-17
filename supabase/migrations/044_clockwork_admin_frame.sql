-- 044_clockwork_admin_frame.sql
-- Add admin-only Clockwork King (Official Voice Support) SVG frame
-- No buy option in store; only grantable/revokable by admin from /rajpanel.

alter table public.avatar_frame_catalog
  add column if not exists is_admin_only boolean not null default false;

alter table public.avatar_frame_catalog
  drop constraint if exists avatar_frame_catalog_price_diamonds_check;

alter table public.avatar_frame_catalog
  add constraint avatar_frame_catalog_price_diamonds_check check (price_diamonds >= 0);

insert into public.avatar_frame_catalog (
  id, name, tier, price_diamonds, tagline, colors, crest_sticker, is_active, is_admin_only, sort_order
) values (
  'clockwork_support',
  'Clockwork King',
  'OFFICIAL',
  0,
  'OFFICIAL Voice Support · Admin Grant Only',
  '["#ffcc5a","#39deff","#1569ee"]'::jsonb,
  '',
  true,
  true,
  5
)
on conflict (id) do update
set
  name = excluded.name,
  tier = excluded.tier,
  price_diamonds = 0,
  tagline = excluded.tagline,
  colors = excluded.colors,
  crest_sticker = excluded.crest_sticker,
  is_active = true,
  is_admin_only = true,
  sort_order = excluded.sort_order;

create or replace function public.avatar_frame_price(p_frame_id text)
returns integer
language sql
stable
security definer
set search_path = public, extensions
as $$
  select price_diamonds
  from public.avatar_frame_catalog
  where id = lower(trim(coalesce(p_frame_id, '')))
    and is_active = true
    and not coalesce(is_admin_only, false)
  limit 1;
$$;

create or replace function public.admin_grant_user_frame(
  p_target_user_id uuid,
  p_frame_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_fid text := lower(trim(coalesce(p_frame_id, '')));
  v_owned text[];
begin
  if p_target_user_id is null or v_fid = '' then
    raise exception 'INVALID_ARGS';
  end if;

  if not exists (
    select 1 from public.avatar_frame_catalog where id = v_fid and is_active = true
  ) then
    raise exception 'INVALID_FRAME';
  end if;

  insert into public.user_avatar_frames (profile_id, frame_id, price_diamonds)
  values (p_target_user_id, v_fid, 0)
  on conflict (profile_id, frame_id) do nothing;

  perform set_config('handover.trusted_rpc', '1', true);
  update public.profiles
  set equipped_frame_id = v_fid
  where id = p_target_user_id;

  select coalesce(array_agg(frame_id order by purchased_at desc), array[]::text[])
  into v_owned
  from public.user_avatar_frames
  where profile_id = p_target_user_id;

  return jsonb_build_object(
    'ok', true,
    'equipped_frame_id', v_fid,
    'owned_frame_ids', v_owned
  );
end;
$$;

create or replace function public.admin_revoke_user_frame(
  p_target_user_id uuid,
  p_frame_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_fid text := lower(trim(coalesce(p_frame_id, '')));
  v_eq text := '';
  v_owned text[];
begin
  if p_target_user_id is null or v_fid = '' then
    raise exception 'INVALID_ARGS';
  end if;

  delete from public.user_avatar_frames
  where profile_id = p_target_user_id and frame_id = v_fid;

  perform set_config('handover.trusted_rpc', '1', true);
  update public.profiles
  set equipped_frame_id = ''
  where id = p_target_user_id and equipped_frame_id = v_fid;

  select coalesce(equipped_frame_id, '') into v_eq
  from public.profiles where id = p_target_user_id;

  select coalesce(array_agg(frame_id order by purchased_at desc), array[]::text[])
  into v_owned
  from public.user_avatar_frames
  where profile_id = p_target_user_id;

  return jsonb_build_object(
    'ok', true,
    'equipped_frame_id', coalesce(v_eq, ''),
    'owned_frame_ids', v_owned
  );
end;
$$;
