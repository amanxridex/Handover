-- Migration 024: 30-Day Daily Login Diamond Rewards (Day 1 = 100 Diamonds -> Day 30 = 2,500 Diamonds)

alter table public.profiles
  add column if not exists daily_reward_day integer not null default 0,
  add column if not exists daily_reward_last_date date,
  add column if not exists daily_reward_streak integer not null default 0,
  add column if not exists daily_reward_total_claimed integer not null default 0;

create table if not exists public.daily_diamond_claims (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  reward_day integer not null check (reward_day between 1 and 30),
  diamonds_awarded integer not null check (diamonds_awarded > 0),
  claim_date date not null,
  streak_at_claim integer not null default 1,
  created_at timestamptz not null default now(),
  unique (profile_id, claim_date)
);

create index if not exists idx_daily_diamond_claims_profile_date
  on public.daily_diamond_claims (profile_id, claim_date desc);

-- Canonical 30-day daily reward table matching src/data/dailyDiamondsSchedule.js
create or replace function public.daily_reward_amount_for_day(p_day integer)
returns integer
language sql
immutable
as $$
  select case greatest(1, least(30, coalesce(p_day, 1)))
    when 1 then 100
    when 2 then 125
    when 3 then 150
    when 4 then 175
    when 5 then 200
    when 6 then 250
    when 7 then 500
    when 8 then 225
    when 9 then 250
    when 10 then 275
    when 11 then 300
    when 12 then 350
    when 13 then 400
    when 14 then 750
    when 15 then 350
    when 16 then 400
    when 17 then 450
    when 18 then 500
    when 19 then 550
    when 20 then 600
    when 21 then 1000
    when 22 then 500
    when 23 then 550
    when 24 then 600
    when 25 then 650
    when 26 then 700
    when 27 then 800
    when 28 then 900
    when 29 then 1000
    when 30 then 2500
    else 100
  end;
$$;

create or replace function public.get_daily_diamond_status(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_prof public.profiles%rowtype;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_claimed_today boolean := false;
  v_cur_day integer := 0;
  v_next_day integer := 1;
  v_streak integer := 0;
  v_reset_ms bigint := 0;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select * into v_prof from public.profiles where id = v_user_id;
  if not found then
    raise exception 'PROFILE_NOT_FOUND';
  end if;

  v_cur_day := coalesce(v_prof.daily_reward_day, 0);
  v_claimed_today := coalesce(v_prof.daily_reward_last_date = v_today, false);
  v_next_day := case
    when v_claimed_today then greatest(1, least(30, v_cur_day))
    when v_cur_day >= 30 or v_cur_day < 1 then 1
    else v_cur_day + 1
  end;

  v_streak := case
    when v_prof.daily_reward_last_date = v_today then coalesce(v_prof.daily_reward_streak, 1)
    when v_prof.daily_reward_last_date = v_today - 1 then coalesce(v_prof.daily_reward_streak, 0)
    else 0
  end;

  v_reset_ms := greatest(
    0,
    floor(extract(epoch from (((v_today + 1)::timestamp at time zone 'Asia/Kolkata') - now())) * 1000)::bigint
  );

  return jsonb_build_object(
    'ok', true,
    'diamonds', coalesce(v_prof.diamonds, 5000),
    'claimed_today', v_claimed_today,
    'current_day', v_cur_day,
    'next_claim_day', v_next_day,
    'next_reward_amount', public.daily_reward_amount_for_day(v_next_day),
    'streak', v_streak,
    'total_claimed_diamonds', coalesce(v_prof.daily_reward_total_claimed, 0),
    'today_date', v_today::text,
    'next_reset_ms', v_reset_ms
  );
end;
$$;

create or replace function public.claim_daily_diamonds(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_prof public.profiles%rowtype;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_cur_day integer := 0;
  v_next_day integer := 1;
  v_award integer := 100;
  v_next_streak integer := 1;
  v_new_balance integer := 0;
  v_total_claimed integer := 0;
  v_reset_ms bigint := 0;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  select * into v_prof
  from public.profiles
  where id = v_user_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'PROFILE_NOT_FOUND');
  end if;

  v_reset_ms := greatest(
    0,
    floor(extract(epoch from (((v_today + 1)::timestamp at time zone 'Asia/Kolkata') - now())) * 1000)::bigint
  );

  if v_prof.daily_reward_last_date = v_today then
    return jsonb_build_object(
      'ok', false,
      'error', 'ALREADY_CLAIMED_TODAY',
      'claimed_today', true,
      'diamonds', coalesce(v_prof.diamonds, 5000),
      'current_day', coalesce(v_prof.daily_reward_day, 1),
      'next_claim_day', coalesce(v_prof.daily_reward_day, 1),
      'next_reward_amount', public.daily_reward_amount_for_day(coalesce(v_prof.daily_reward_day, 1)),
      'streak', coalesce(v_prof.daily_reward_streak, 1),
      'total_claimed_diamonds', coalesce(v_prof.daily_reward_total_claimed, 0),
      'next_reset_ms', v_reset_ms
    );
  end if;

  v_cur_day := coalesce(v_prof.daily_reward_day, 0);
  v_next_day := case
    when v_cur_day >= 30 or v_cur_day < 1 then 1
    else v_cur_day + 1
  end;
  v_award := public.daily_reward_amount_for_day(v_next_day);
  v_next_streak := case
    when v_prof.daily_reward_last_date = v_today - 1 then coalesce(v_prof.daily_reward_streak, 0) + 1
    else 1
  end;

  insert into public.daily_diamond_claims (
    profile_id, reward_day, diamonds_awarded, claim_date, streak_at_claim
  )
  values (
    v_user_id, v_next_day, v_award, v_today, v_next_streak
  );

  perform set_config('handover.trusted_rpc', '1', true);

  update public.profiles
  set diamonds = coalesce(diamonds, 0) + v_award,
      daily_reward_day = v_next_day,
      daily_reward_last_date = v_today,
      daily_reward_streak = v_next_streak,
      daily_reward_total_claimed = coalesce(daily_reward_total_claimed, 0) + v_award
  where id = v_user_id
  returning diamonds, daily_reward_total_claimed
  into v_new_balance, v_total_claimed;

  return jsonb_build_object(
    'ok', true,
    'claimed_today', true,
    'claimed_day', v_next_day,
    'current_day', v_next_day,
    'next_claim_day', v_next_day,
    'awarded', v_award,
    'next_reward_amount', v_award,
    'diamonds', v_new_balance,
    'streak', v_next_streak,
    'total_claimed_diamonds', v_total_claimed,
    'today_date', v_today::text,
    'next_reset_ms', v_reset_ms
  );
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'ALREADY_CLAIMED_TODAY', 'claimed_today', true);
end;
$$;

grant execute on function public.daily_reward_amount_for_day(integer) to anon, authenticated;
grant execute on function public.get_daily_diamond_status(text) to anon, authenticated;
grant execute on function public.claim_daily_diamonds(text) to anon, authenticated;
