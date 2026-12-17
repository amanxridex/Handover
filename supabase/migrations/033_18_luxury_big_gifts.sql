-- Migration 033: 18 Custom Luxury Big Gifts (12 Romance + 6 Grand Gifts)
-- Adds romantic-ferris-wheel, swan-couple-heart, candlelight-dinner, luxury-super-yacht, gold-cyber-chopper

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
    -- Grand Romance Big Gifts (12)
    when 'teddy-roses' then 300
    when 'chocolate-crown-box' then 350
    when 'love-lock-key' then 400
    when 'crystal-rose-bouquet' then 450
    when 'proposal-ring' then 500
    when 'candlelight-dinner' then 600
    when 'diamond-ring-box' then 650
    when 'cupids-golden-bow' then 700
    when 'couple-hug' then 800
    when 'swan-couple-heart' then 900
    when 'romantic-ferris-wheel' then 1100
    when 'fairy-carriage' then 1200
    -- Mega Luxury Big Gifts (6)
    when 'super-sports-car' then 1500
    when 'gold-cyber-chopper' then 2200
    when 'golden-private-jet' then 2500
    when 'luxury-super-yacht' then 3000
    when 'diamond-castle' then 5000
    when 'celestial-phoenix' then 10000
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
