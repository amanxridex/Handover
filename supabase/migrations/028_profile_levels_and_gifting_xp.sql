-- Migration 028: Profile Gifting Levels (Lv.1 Bronze -> Lv.10 Celestial) & Diamond Gift Tracking
-- Note: Sending a gift consumes spendable diamonds from sender only; recipient never gains spendable diamonds.
-- Instead, sender gains gift_diamonds_sent & gifting_xp, and targeted recipient gains gift_diamonds_received & gifting_xp.

alter table public.profiles
  add column if not exists gift_diamonds_sent bigint not null default 0,
  add column if not exists gift_diamonds_received bigint not null default 0,
  add column if not exists gifting_xp bigint not null default 0,
  add column if not exists profile_level integer not null default 1;

create table if not exists public.diamond_gift_events (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references public.audio_rooms(id) on delete set null,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid references public.profiles(id) on delete set null,
  sticker_id text not null,
  diamonds_spent integer not null check (diamonds_spent > 0),
  created_at timestamptz not null default now()
);

create index if not exists idx_diamond_gift_events_sender
  on public.diamond_gift_events (sender_id, created_at desc);

create index if not exists idx_diamond_gift_events_recipient
  on public.diamond_gift_events (recipient_id, created_at desc)
  where recipient_id is not null;

-- Canonical 10-level thresholds matching src/data/profileLevels.js
create or replace function public.compute_profile_level_from_xp(p_xp bigint)
returns integer
language sql
immutable
as $$
  select case
    when coalesce(p_xp, 0) >= 10000000 then 10 -- Celestial
    when coalesce(p_xp, 0) >= 6000000  then 9  -- Mythic
    when coalesce(p_xp, 0) >= 3500000  then 8  -- Diamond
    when coalesce(p_xp, 0) >= 2000000  then 7  -- Ruby
    when coalesce(p_xp, 0) >= 1200000  then 6  -- Sapphire
    when coalesce(p_xp, 0) >= 700000   then 5  -- Emerald
    when coalesce(p_xp, 0) >= 350000   then 4  -- Platinum
    when coalesce(p_xp, 0) >= 150000   then 3  -- Gold
    when coalesce(p_xp, 0) >= 50000    then 2  -- Silver
    else 1                                     -- Bronze
  end;
$$;

-- Updated atomic sticker gift RPC:
-- 1) Deducts spendable diamonds ONLY from sender (v_user_id)
-- 2) Increments sender gift_diamonds_sent + gifting_xp
-- 3) If target is another user, increments target gift_diamonds_received + gifting_xp (never target spendable diamonds)
create or replace function public.spend_diamonds_for_room_sticker(
  p_session_token text,
  p_room_id uuid,
  p_sticker_id text,
  p_cost integer default null,
  p_target_user_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_sid text := lower(trim(coalesce(p_sticker_id, '')));
  v_cost integer;
  v_cur integer;
  v_next integer;
  v_sender_sent bigint := 0;
  v_sender_recv bigint := 0;
  v_sender_xp bigint := 0;
  v_sender_lvl integer := 1;
  v_target_id uuid := null;
  v_rec_recv bigint := 0;
  v_rec_xp bigint := 0;
  v_rec_lvl integer := 1;
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'UNAUTHORIZED');
  end if;

  if p_target_user_id is not null and p_target_user_id <> v_user_id then
    v_target_id := p_target_user_id;
  end if;

  -- Canonical price table matching src/data/roomStickers.js
  v_cost := case v_sid
    when 'wave' then 5
    when 'clap' then 5
    when 'fire' then 10
    when '100' then 10
    when 'tears-of-joy' then 10
    when 'red-heart' then 10
    when 'salute' then 10
    when 'eyes' then 10
    when 'poo' then 10
    when 'party' then 15
    when 'party-face' then 15
    when 'clown' then 15
    when 'rofl' then 15
    when 'skull' then 15
    when 'zany' then 15
    when 'heart-eyes' then 15
    when 'heart-arrow' then 20
    when 'mind-blown' then 20
    when 'shush' then 20
    when 'ghost' then 20
    when 'kiss' then 25
    when 'devil' then 25
    when 'alien' then 25
    when 'angel' then 30
    when 'champagne' then 35
    when 'sparkle-star' then 40
    when 'star' then 50
    when 'lightning' then 75
    when 'sunglasses' then 75
    when 'gem' then 100
    when 'rocket' then 100
    when 'crown' then 150
    when 'trophy' then 200
    when 'money-wings' then 250
    when 'unicorn' then 300
    when 'dragon' then 500
    else least(5000, greatest(1, coalesce(p_cost, 10)))
  end;

  perform id from public.profiles where id = v_user_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'PROFILE_NOT_FOUND');
  end if;

  perform set_config('handover.trusted_rpc', '1', true);

  update public.profiles
  set diamonds = coalesce(diamonds, 10000) - v_cost,
      gift_diamonds_sent = coalesce(gift_diamonds_sent, 0) + v_cost,
      gifting_xp = coalesce(gifting_xp, 0) + v_cost,
      profile_level = public.compute_profile_level_from_xp(coalesce(gifting_xp, 0) + v_cost)
  where id = v_user_id
    and coalesce(diamonds, 10000) >= v_cost
  returning diamonds, gift_diamonds_sent, gift_diamonds_received, gifting_xp, profile_level
  into v_next, v_sender_sent, v_sender_recv, v_sender_xp, v_sender_lvl;

  if not found then
    select coalesce(diamonds, 0) into v_cur from public.profiles where id = v_user_id;
    return jsonb_build_object(
      'ok', false,
      'error', 'INSUFFICIENT_DIAMONDS',
      'diamonds', coalesce(v_cur, 0),
      'required', v_cost
    );
  end if;

  -- If gifted to another user, credit recipient gift counters & level XP (NEVER spendable diamonds)
  if v_target_id is not null then
    update public.profiles
    set gift_diamonds_received = coalesce(gift_diamonds_received, 0) + v_cost,
        gifting_xp = coalesce(gifting_xp, 0) + v_cost,
        profile_level = public.compute_profile_level_from_xp(coalesce(gifting_xp, 0) + v_cost)
    where id = v_target_id
    returning gift_diamonds_received, gifting_xp, profile_level
    into v_rec_recv, v_rec_xp, v_rec_lvl;
  end if;

  insert into public.diamond_gift_events (
    room_id, sender_id, recipient_id, sticker_id, diamonds_spent
  ) values (
    p_room_id, v_user_id, v_target_id, v_sid, v_cost
  );

  return jsonb_build_object(
    'ok', true,
    'diamonds', v_next,
    'spent', v_cost,
    'sticker_id', v_sid,
    'sender_gift_diamonds_sent', v_sender_sent,
    'sender_gift_diamonds_received', v_sender_recv,
    'sender_gifting_xp', v_sender_xp,
    'sender_level', v_sender_lvl,
    'recipient_id', v_target_id,
    'recipient_gift_diamonds_received', v_rec_recv,
    'recipient_gifting_xp', v_rec_xp,
    'recipient_level', v_rec_lvl
  );
end;
$$;

-- Public profile gifting stats lookup (used when visiting any user's profile or refreshing own)
create or replace function public.get_profile_gifting_stats(
  p_profile_id uuid default null,
  p_username text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_clean_user text := lower(trim(regexp_replace(coalesce(p_username, ''), '^@+', '')));
  v_prof public.profiles%rowtype;
  v_xp bigint := 0;
  v_lvl integer := 1;
begin
  if p_profile_id is not null then
    select * into v_prof from public.profiles where id = p_profile_id;
  elsif length(v_clean_user) > 0 then
    select * into v_prof
    from public.profiles
    where lower(trim(username)) = v_clean_user
    limit 1;
  else
    return jsonb_build_object('ok', false, 'error', 'MISSING_PROFILE_KEY');
  end if;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'PROFILE_NOT_FOUND');
  end if;

  v_xp := coalesce(v_prof.gifting_xp, coalesce(v_prof.gift_diamonds_sent, 0) + coalesce(v_prof.gift_diamonds_received, 0), 0);
  v_lvl := public.compute_profile_level_from_xp(v_xp);

  return jsonb_build_object(
    'ok', true,
    'profile_id', v_prof.id,
    'gift_diamonds_sent', coalesce(v_prof.gift_diamonds_sent, 0),
    'gift_diamonds_received', coalesce(v_prof.gift_diamonds_received, 0),
    'gifting_xp', v_xp,
    'profile_level', v_lvl,
    'diamonds', coalesce(v_prof.diamonds, 5000)
  );
end;
$$;

grant execute on function public.compute_profile_level_from_xp(bigint) to anon, authenticated;
grant execute on function public.spend_diamonds_for_room_sticker(text, uuid, text, integer, uuid) to anon, authenticated;
grant execute on function public.get_profile_gifting_stats(uuid, text) to anon, authenticated;
