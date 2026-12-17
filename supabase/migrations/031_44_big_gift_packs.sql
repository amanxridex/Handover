-- Migration 031: Expand Big Illustrated Room Gift Packs to 44 Transparent Full-Room Gifts
-- Canonical prices matching src/data/roomStickers.js across Romance, Grand, Mythic & Sky, and Party & DJ packs.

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

  v_cost := case v_sid
    -- Romance & Love Big Gifts (13)
    when 'single-rose' then 100
    when 'love-chocolates' then 150
    when 'love-letter' then 180
    when 'velvet-kiss' then 200
    when 'rose-bouquet' then 220
    when 'plush-teddy' then 250
    when 'teddy-roses' then 300
    when 'wedding-bells' then 350
    when 'champagne-toast' then 400
    when 'diamond-ring-3d' then 450
    when 'proposal-ring' then 500
    when 'couple-hug' then 800
    when 'fairy-carriage' then 1200
    -- Grand Luxury & Rides Big Gifts (13)
    when 'mystery-gift-box' then 600
    when 'gold-bag' then 750
    when 'royal-crown-3d' then 900
    when 'mega-diamond' then 1000
    when 'golden-cup' then 1100
    when 'moon-rocket' then 1400
    when 'super-sports-car' then 1500
    when 'ufo-saucer' then 1600
    when 'luxury-yacht' then 1800
    when 'vip-chopper' then 2000
    when 'golden-private-jet' then 2500
    when 'diamond-castle' then 5000
    when 'celestial-phoenix' then 10000
    -- Mythic & Sky Big Gifts (9)
    when 'lucky-clover' then 280
    when 'neon-butterfly' then 320
    when 'shooting-star-3d' then 450
    when 'supernova-star' then 500
    when 'magic-wand-3d' then 550
    when 'sky-rainbow' then 650
    when 'crystal-ball-3d' then 700
    when 'saturn-planet' then 850
    when 'cosmic-comet' then 950
    -- Party & DJ Big Gifts (9)
    when 'confetti-cannon' then 220
    when 'stage-drum' then 260
    when 'celebration-cake' then 300
    when 'pro-gamepad' then 350
    when 'studio-headphones' then 380
    when 'golden-mic' then 420
    when 'rock-guitar' then 480
    when 'disco-ball' then 600
    when 'sky-fireworks' then 900
    -- Standard Emoji Sticker Packs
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
    else least(10000, greatest(1, coalesce(p_cost, 10)))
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

grant execute on function public.spend_diamonds_for_room_sticker(text, uuid, text, integer, uuid) to anon, authenticated;
