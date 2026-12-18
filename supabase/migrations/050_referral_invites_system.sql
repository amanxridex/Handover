-- Migration 050: End-to-End Invite & Deferred APK Referral System (5K -> 10K -> 15K -> +5K/invite)

alter table public.profiles
  add column if not exists invite_code text;

create unique index if not exists idx_profiles_invite_code_unique
  on public.profiles (lower(invite_code))
  where invite_code is not null;

-- Backfill clean unique invite codes for existing profiles
do $$
declare
  rec record;
  v_base text;
  v_code text;
begin
  perform set_config('handover.trusted_rpc', '1', true);
  for rec in
    select id, username
    from public.profiles
    where invite_code is null or trim(invite_code) = ''
  loop
    v_base := upper(regexp_replace(coalesce(rec.username, 'USER'), '[^a-zA-Z0-9]', '', 'g'));
    if length(v_base) < 3 then
      v_base := 'HO' || upper(substr(replace(rec.id::text, '-', ''), 1, 6));
    end if;
    v_base := substr(v_base, 1, 10);
    v_code := v_base;
    if exists (select 1 from public.profiles p where lower(p.invite_code) = lower(v_code) and p.id <> rec.id) then
      v_code := v_base || upper(substr(replace(rec.id::text, '-', ''), 1, 4));
    end if;
    update public.profiles set invite_code = v_code where id = rec.id;
  end loop;
end;
$$;

create or replace function public.ensure_profile_invite_code()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_base text;
  v_code text;
begin
  if new.invite_code is null or trim(new.invite_code) = '' then
    v_base := upper(regexp_replace(coalesce(new.username, 'HO'), '[^a-zA-Z0-9]', '', 'g'));
    if length(v_base) < 3 then
      v_base := 'HO' || upper(substr(replace(coalesce(new.id, gen_random_uuid())::text, '-', ''), 1, 6));
    end if;
    v_base := substr(v_base, 1, 10);
    v_code := v_base;
    if exists (select 1 from public.profiles p where lower(p.invite_code) = lower(v_code) and p.id <> new.id) then
      v_code := v_base || upper(substr(replace(coalesce(new.id, gen_random_uuid())::text, '-', ''), 1, 4));
    end if;
    new.invite_code := v_code;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_ensure_profile_invite_code on public.profiles;
create trigger trg_ensure_profile_invite_code
before insert on public.profiles
for each row
execute function public.ensure_profile_invite_code();

create table if not exists public.referral_clicks (
  id uuid primary key default gen_random_uuid(),
  invite_code text not null,
  referrer_id uuid references public.profiles(id) on delete cascade,
  ip_hash text not null,
  ua_family text not null default '',
  matched_user_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_referral_clicks_ip_created
  on public.referral_clicks (ip_hash, created_at desc);

create table if not exists public.referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_id uuid not null references public.profiles(id) on delete cascade,
  referred_user_id uuid not null unique references public.profiles(id) on delete cascade,
  invite_code text not null,
  attribution_source text not null default 'link',
  invite_number integer not null check (invite_number >= 1),
  reward_diamonds integer not null check (reward_diamonds >= 5000),
  created_at timestamptz not null default now()
);

create index if not exists idx_referrals_referrer_created
  on public.referrals (referrer_id, created_at desc);

create or replace function public.claim_referral_reward(
  p_referred_user_id uuid,
  p_invite_code text default null,
  p_ip_hash text default null,
  p_ua_family text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_existing public.referrals%rowtype;
  v_clean_code text := upper(trim(coalesce(p_invite_code, '')));
  v_referrer public.profiles%rowtype;
  v_click_id uuid;
  v_click_referrer_id uuid;
  v_source text := 'link';
  v_invite_number integer := 1;
  v_reward integer := 5000;
  v_next_bal integer := 0;
begin
  if p_referred_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'INVALID_USER');
  end if;

  select * into v_existing
  from public.referrals
  where referred_user_id = p_referred_user_id;

  if found then
    return jsonb_build_object(
      'ok', true,
      'already_claimed', true,
      'referrer_id', v_existing.referrer_id,
      'invite_number', v_existing.invite_number,
      'reward_diamonds', v_existing.reward_diamonds
    );
  end if;

  if v_clean_code <> '' then
    select * into v_referrer
    from public.profiles
    where lower(invite_code) = lower(v_clean_code)
       or lower(username) = lower(v_clean_code)
    order by case when lower(invite_code) = lower(v_clean_code) then 0 else 1 end
    limit 1;
    v_source := 'link';
  end if;

  -- Deferred APK Attribution: match recent click from same IP hash within 24h
  if v_referrer.id is null and nullif(trim(coalesce(p_ip_hash, '')), '') is not null then
    select rc.id, rc.invite_code, rc.referrer_id
    into v_click_id, v_clean_code, v_click_referrer_id
    from public.referral_clicks rc
    where rc.ip_hash = trim(p_ip_hash)
      and rc.matched_user_id is null
      and rc.created_at >= now() - interval '24 hours'
    order by rc.created_at desc
    limit 1;
    if v_click_referrer_id is not null then
      select * into v_referrer from public.profiles where id = v_click_referrer_id;
      if v_referrer.id is not null then
        v_source := 'deferred_apk';
      end if;
    end if;
  end if;

  if v_referrer.id is null then
    return jsonb_build_object('ok', false, 'error', 'REFERRER_NOT_FOUND');
  end if;

  if v_referrer.id = p_referred_user_id then
    return jsonb_build_object('ok', false, 'error', 'SELF_REFERRAL_NOT_ALLOWED');
  end if;

  perform id from public.profiles where id = v_referrer.id for update;

  select count(*)::integer + 1 into v_invite_number
  from public.referrals
  where referrer_id = v_referrer.id;

  v_reward := v_invite_number * 5000;

  perform set_config('handover.trusted_rpc', '1', true);

  insert into public.referrals (
    referrer_id,
    referred_user_id,
    invite_code,
    attribution_source,
    invite_number,
    reward_diamonds
  ) values (
    v_referrer.id,
    p_referred_user_id,
    coalesce(v_referrer.invite_code, v_clean_code),
    v_source,
    v_invite_number,
    v_reward
  );

  if v_click_id is not null then
    update public.referral_clicks
    set matched_user_id = p_referred_user_id
    where id = v_click_id;
  end if;

  update public.profiles
  set diamonds = coalesce(diamonds, 0) + v_reward
  where id = v_referrer.id
  returning diamonds into v_next_bal;

  return jsonb_build_object(
    'ok', true,
    'already_claimed', false,
    'referrer_id', v_referrer.id,
    'referrer_username', v_referrer.username,
    'referrer_full_name', v_referrer.full_name,
    'invite_code', coalesce(v_referrer.invite_code, v_clean_code),
    'attribution_source', v_source,
    'invite_number', v_invite_number,
    'reward_diamonds', v_reward,
    'referrer_diamonds', v_next_bal
  );
end;
$$;

revoke all on function public.claim_referral_reward(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.claim_referral_reward(uuid, text, text, text) to service_role;
