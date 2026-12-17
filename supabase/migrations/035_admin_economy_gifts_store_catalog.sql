-- Migration 035: Dynamic Admin Economy Catalogs (Gifts, Frames, INR Top-Up Packs)
-- Enables live Admin pricing & image uploads with backend RPC enforcement.

create table if not exists public.room_gift_catalog (
  id text primary key,
  label text not null,
  emoji text not null default '🎁',
  pack text not null default 'romance',
  cost integer not null check (cost >= 1 and cost <= 1000000),
  tier text not null default 'big-love',
  is_big_gift boolean not null default true,
  glow_color text not null default '#ff4d8d',
  glow_secondary text not null default '#fde047',
  headline text not null default '',
  particle_glyphs jsonb not null default '["✨","💎","💖"]'::jsonb,
  image_url text not null,
  is_active boolean not null default true,
  sort_order integer not null default 100,
  updated_at timestamptz not null default now()
);

create index if not exists idx_room_gift_catalog_active_sort
  on public.room_gift_catalog (is_active, sort_order asc, id asc);

create table if not exists public.avatar_frame_catalog (
  id text primary key,
  name text not null,
  tier text not null default 'EPIC',
  price_diamonds integer not null check (price_diamonds >= 1 and price_diamonds <= 5000000),
  tagline text not null default '',
  colors jsonb not null default '["#38bdf8","#c084fc","#f472b6"]'::jsonb,
  crest_sticker text not null default '',
  is_active boolean not null default true,
  sort_order integer not null default 100,
  updated_at timestamptz not null default now()
);

create table if not exists public.diamond_topup_pack_catalog (
  id text primary key,
  title text not null,
  badge text not null default '',
  diamonds integer not null check (diamonds >= 1),
  base_diamonds integer not null default 0,
  bonus_diamonds integer not null default 0,
  amount_paise integer not null check (amount_paise >= 100),
  currency text not null default 'inr',
  sticker_url text not null default '/stickers/gem.webp',
  accent text not null default '#2563eb',
  subtitle text not null default '',
  is_active boolean not null default true,
  sort_order integer not null default 100,
  updated_at timestamptz not null default now()
);

-- Seed 18 Custom Luxury Big Gifts + 36 Standard Stickers
insert into public.room_gift_catalog (
  id, label, emoji, pack, cost, tier, is_big_gift, glow_color, glow_secondary, headline, particle_glyphs, image_url, sort_order
) values
  ('proposal-ring', 'Marry Me', '💍', 'romance', 500, 'big-love', true, '#ff4d8d', '#fda4af', 'Proposed in the Room!', '["💍","🌹","💖","✨"]', '/stickers/gifts/proposal-ring.webp', 10),
  ('diamond-ring-box', 'Heart Ring', '💎', 'romance', 650, 'big-love', true, '#38bdf8', '#f43f5e', 'Opened a Velvet Heart Ring!', '["💎","💍","🌹","✨"]', '/stickers/gifts/diamond-ring-box.webp', 11),
  ('crystal-rose-bouquet', 'Rose Bouquet', '💐', 'romance', 450, 'big-love', true, '#fb7185', '#fde047', 'Sent a Crystal Rose Bouquet!', '["💐","🌹","💖","✨"]', '/stickers/gifts/crystal-rose-bouquet.webp', 12),
  ('cupids-golden-bow', 'Cupid''s Bow', '💘', 'romance', 700, 'big-love', true, '#f43f5e', '#fde047', 'Shot Cupid''s Golden Arrow!', '["💘","👼","✨","❤️"]', '/stickers/gifts/cupids-golden-bow.webp', 13),
  ('love-lock-key', 'Love Lock', '🔐', 'romance', 400, 'big-love', true, '#fb7185', '#f59e0b', 'Locked Hearts Together!', '["🔐","🗝️","💖","✨"]', '/stickers/gifts/love-lock-key.webp', 14),
  ('chocolate-crown-box', 'Truffle Box', '🍫', 'romance', 350, 'big-love', true, '#f43f5e', '#fbbf24', 'Sent Royal Truffles & Roses!', '["🍫","🌹","👑","✨"]', '/stickers/gifts/chocolate-crown-box.webp', 15),
  ('couple-hug', 'Soulmate', '💑', 'romance', 800, 'big-love', true, '#ec4899', '#fbbf24', 'Soulmate Embrace!', '["💕","✨","🌙","🌹"]', '/stickers/gifts/couple-hug.webp', 16),
  ('teddy-roses', 'Love Bear', '🧸', 'romance', 300, 'big-love', true, '#fb7185', '#f43f5e', 'Sent a Velvet Love Bear!', '["🧸","🌹","❤️","✨"]', '/stickers/gifts/teddy-roses.webp', 17),
  ('fairy-carriage', 'Royal Date', '🐎', 'romance', 1200, 'big-love', true, '#f59e0b', '#fb7185', 'Royal Date Arrival!', '["✨","👑","🌹","💛"]', '/stickers/gifts/fairy-carriage.webp', 18),
  ('romantic-ferris-wheel', 'Love Wheel', '🎡', 'romance', 1100, 'big-love', true, '#f472b6', '#fbbf24', 'Lit Up the Love Ferris Wheel!', '["🎡","💖","🌸","✨"]', '/stickers/gifts/romantic-ferris-wheel.webp', 19),
  ('swan-couple-heart', 'Royal Swans', '🦢', 'romance', 900, 'big-love', true, '#38bdf8', '#fde047', 'Gifted Royal Crowned Swans!', '["🦢","👑","💎","✨"]', '/stickers/gifts/swan-couple-heart.webp', 20),
  ('candlelight-dinner', 'Candlelight', '🥂', 'romance', 600, 'big-love', true, '#fbbf24', '#f43f5e', 'Served a Candlelight Champagne Toast!', '["🥂","🕯️","🌹","✨"]', '/stickers/gifts/candlelight-dinner.webp', 21),
  ('super-sports-car', 'Hypercar', '🏎️', 'grand', 1500, 'big-grand', true, '#ef4444', '#38bdf8', 'Pulled Up in a Hypercar!', '["🏎️","⚡","💨","🔥"]', '/stickers/gifts/super-sports-car.webp', 30),
  ('golden-private-jet', 'VIP Jet', '🛩️', 'grand', 2500, 'big-grand', true, '#38bdf8', '#fde047', 'VIP Private Jet Flyby!', '["🛩️","✨","💎","⭐"]', '/stickers/gifts/golden-private-jet.webp', 31),
  ('luxury-super-yacht', 'Super Yacht', '🛥️', 'grand', 3000, 'big-grand', true, '#0ea5e9', '#fde047', 'Docked the Mega Super Yacht!', '["🛥️","🌊","💎","✨"]', '/stickers/gifts/luxury-super-yacht.webp', 32),
  ('gold-cyber-chopper', 'VIP Chopper', '🚁', 'grand', 2200, 'big-grand', true, '#f59e0b', '#22d3ee', 'Arrived in the Gold VIP Chopper!', '["🚁","⚡","💎","✨"]', '/stickers/gifts/gold-cyber-chopper.webp', 33),
  ('diamond-castle', 'Dream Castle', '🏰', 'grand', 5000, 'big-mythic', true, '#a855f7', '#38bdf8', 'Summoned the Crystal Castle!', '["🏰","💎","🌟","✨"]', '/stickers/gifts/diamond-castle.webp', 34),
  ('celestial-phoenix', 'Phoenix', '🔥', 'grand', 10000, 'big-celestial', true, '#f97316', '#fde047', 'Unleashed the Cosmic Phoenix!', '["🔥","🌟","⚡","👑"]', '/stickers/gifts/celestial-phoenix.webp', 35),
  ('wave', 'Wave', '👋', 'vibes', 5, 'standard', false, '#38bdf8', '#fde047', '', '[]', '/stickers/wave.webp', 101),
  ('clap', 'Clap', '👏', 'vibes', 5, 'standard', false, '#38bdf8', '#fde047', '', '[]', '/stickers/clap.webp', 102),
  ('fire', 'Lit', '🔥', 'vibes', 10, 'standard', false, '#f97316', '#fde047', '', '[]', '/stickers/fire.webp', 103),
  ('100', '100%', '💯', 'vibes', 10, 'standard', false, '#ef4444', '#fde047', '', '[]', '/stickers/100.webp', 104),
  ('salute', 'Respect', '🫡', 'vibes', 10, 'standard', false, '#22c55e', '#fde047', '', '[]', '/stickers/salute.webp', 105),
  ('party-face', 'Vibe', '🥳', 'vibes', 15, 'standard', false, '#f59e0b', '#ec4899', '', '[]', '/stickers/party-face.webp', 106),
  ('party', 'Party', '🎉', 'vibes', 15, 'standard', false, '#38bdf8', '#ec4899', '', '[]', '/stickers/party.webp', 107),
  ('tears-of-joy', 'LOL', '😂', 'meme', 10, 'standard', false, '#fde047', '#38bdf8', '', '[]', '/stickers/tears-of-joy.webp', 110),
  ('eyes', 'Sus', '👀', 'meme', 10, 'standard', false, '#38bdf8', '#a855f7', '', '[]', '/stickers/eyes.webp', 111),
  ('poo', 'Nope', '💩', 'meme', 10, 'standard', false, '#b45309', '#fde047', '', '[]', '/stickers/poo.webp', 112),
  ('clown', 'Clown', '🤡', 'meme', 15, 'standard', false, '#ef4444', '#fde047', '', '[]', '/stickers/clown.webp', 113),
  ('rofl', 'ROFL', '🤣', 'meme', 15, 'standard', false, '#fde047', '#f97316', '', '[]', '/stickers/rofl.webp', 114),
  ('skull', 'Dead', '💀', 'meme', 15, 'standard', false, '#94a3b8', '#ffffff', '', '[]', '/stickers/skull.webp', 115),
  ('zany', 'Crazy', '🤪', 'meme', 15, 'standard', false, '#ec4899', '#fde047', '', '[]', '/stickers/zany.webp', 116),
  ('mind-blown', 'Boom', '🤯', 'meme', 20, 'rare', false, '#f97316', '#fde047', '', '[]', '/stickers/mind-blown.webp', 117),
  ('shush', 'Quiet', '🤫', 'meme', 20, 'rare', false, '#a855f7', '#38bdf8', '', '[]', '/stickers/shush.webp', 118),
  ('ghost', 'Ghost', '👻', 'meme', 20, 'rare', false, '#e2e8f0', '#38bdf8', '', '[]', '/stickers/ghost.webp', 119),
  ('devil', 'Savage', '😈', 'meme', 25, 'rare', false, '#a855f7', '#ef4444', '', '[]', '/stickers/devil.webp', 120),
  ('alien', 'Alien', '👽', 'meme', 25, 'rare', false, '#22c55e', '#38bdf8', '', '[]', '/stickers/alien.webp', 121),
  ('red-heart', 'Love', '❤️', 'love', 10, 'standard', false, '#ef4444', '#fb7185', '', '[]', '/stickers/red-heart.webp', 130),
  ('heart-eyes', 'Adore', '😍', 'love', 15, 'standard', false, '#ec4899', '#fde047', '', '[]', '/stickers/heart-eyes.webp', 131),
  ('heart-arrow', 'Cupid', '💘', 'love', 20, 'rare', false, '#f43f5e', '#fda4af', '', '[]', '/stickers/heart-arrow.webp', 132),
  ('kiss', 'Kiss', '💋', 'love', 25, 'rare', false, '#e11d48', '#fb7185', '', '[]', '/stickers/kiss.webp', 133),
  ('angel', 'Angel', '😇', 'love', 30, 'rare', false, '#38bdf8', '#fde047', '', '[]', '/stickers/angel.webp', 134),
  ('champagne', 'Cheers', '🥂', 'love', 35, 'rare', false, '#fde047', '#f59e0b', '', '[]', '/stickers/champagne.webp', 135),
  ('sparkle-star', 'Starstruck', '🤩', 'love', 40, 'epic', false, '#fde047', '#ec4899', '', '[]', '/stickers/sparkle-star.webp', 136),
  ('star', 'Superstar', '⭐', 'love', 50, 'epic', false, '#fbbf24', '#fde047', '', '[]', '/stickers/star.webp', 137),
  ('lightning', 'Volt', '⚡', 'vip', 75, 'epic', false, '#fde047', '#38bdf8', '', '[]', '/stickers/lightning.webp', 140),
  ('sunglasses', 'Boss', '😎', 'vip', 75, 'epic', false, '#38bdf8', '#fde047', '', '[]', '/stickers/sunglasses.webp', 141),
  ('gem', 'Diamond', '💎', 'vip', 100, 'vip', false, '#38bdf8', '#a855f7', '', '[]', '/stickers/gem.webp', 142),
  ('rocket', 'To Moon', '🚀', 'vip', 100, 'vip', false, '#ef4444', '#fde047', '', '[]', '/stickers/rocket.webp', 143),
  ('crown', 'Royalty', '👑', 'vip', 150, 'vip', false, '#f59e0b', '#fde047', '', '[]', '/stickers/crown.webp', 144),
  ('trophy', 'Champion', '🏆', 'vip', 200, 'vip', false, '#fbbf24', '#f97316', '', '[]', '/stickers/trophy.webp', 145),
  ('money-wings', 'Big Flex', '💸', 'vip', 250, 'vip', false, '#22c55e', '#fde047', '', '[]', '/stickers/money-wings.webp', 146),
  ('unicorn', 'Mythic', '🦄', 'vip', 300, 'legend', false, '#e879f9', '#38bdf8', '', '[]', '/stickers/unicorn.webp', 147),
  ('dragon', 'Dragon', '🐉', 'vip', 500, 'legend', false, '#ef4444', '#fde047', '', '[]', '/stickers/dragon.webp', 148)
on conflict (id) do nothing;

-- Seed 10 Animated Avatar Frames (10x Luxury Pricing)
insert into public.avatar_frame_catalog (
  id, name, tier, price_diamonds, tagline, colors, crest_sticker, sort_order
) values
  ('prism_halo', 'Prism Halo', 'RARE', 6000, 'Triple holographic prism rings & diamond glints', '["#38bdf8","#c084fc","#f472b6"]', '', 1),
  ('cyber_circuit', 'Cyber Circuit', 'EPIC', 9000, 'Counter-rotating HUD brackets & laser nodes', '["#00f0ff","#6366f1","#22d3ee"]', '', 2),
  ('lightning_surge', 'Lightning Surge', 'EPIC', 12000, 'High-voltage plasma arc & thunderbolts', '["#fde047","#38bdf8","#2563eb"]', '/stickers/lightning.webp', 3),
  ('solar_flare', 'Solar Flare', 'EPIC', 15000, 'Blazing solar corona spikes & molten embers', '["#fb923c","#ef4444","#fde047"]', '/stickers/fire.webp', 4),
  ('neon_glitch', 'Neon Cyber Strobe', 'LEGENDARY', 18000, 'Chromatic RGB strobe rings & neon shards', '["#ec4899","#06b6d4","#facc15"]', '', 5),
  ('golden_laurel', 'Champion Gold Crest', 'LEGENDARY', 25000, '24K gilded royal wings & diamond crown', '["#fbbf24","#fef08a","#d97706"]', '/stickers/crown.webp', 6),
  ('galaxy_vortex', 'Galaxy Vortex', 'MYTHIC', 32000, 'Cosmic spiral nebula & orbiting starfield', '["#818cf8","#e879f9","#38bdf8"]', '/stickers/sparkle-star.webp', 7),
  ('void_eclipse', 'Void Eclipse', 'MYTHIC', 40000, 'Ultraviolet shockwave & dark matter corona', '["#a855f7","#ec4899","#312e81"]', '', 8),
  ('audio_equalizer', 'RGB Beat Ring', 'VIP', 50000, '24-band flashing radial DJ bass visualizer', '["#22c55e","#38bdf8","#a855f7"]', '', 9),
  ('dragon_inferno', 'Dragon Sovereign', 'GRANDMASTER', 75000, 'Imperial crimson-gold dragon horns & flame aura', '["#ef4444","#facc15","#fb923c"]', '/stickers/dragon.webp', 10)
on conflict (id) do nothing;

-- Seed 6 INR Top-Up Store Packs
insert into public.diamond_topup_pack_catalog (
  id, title, badge, diamonds, base_diamonds, bonus_diamonds, amount_paise, sticker_url, accent, subtitle, sort_order
) values
  ('starter_crate', 'Starter Loot Crate', '', 500, 500, 0, 4900, '/stickers/gem.webp', '#2563eb', 'Quick sticker boost', 1),
  ('spark_crate', 'Spark Loot Box', '+20% Bonus', 1200, 1000, 200, 9900, '/stickers/lightning.webp', '#0284c7', '1,000 + 200 bonus 💎', 2),
  ('royal_crate', 'Royal Treasure Chest', 'POPULAR', 3500, 2800, 700, 24900, '/stickers/crown.webp', '#7c3aed', '2,800 + 700 bonus 💎', 3),
  ('mega_crate', 'Mega Vault Crate', '+29% Bonus', 8000, 6200, 1800, 49900, '/stickers/trophy.webp', '#d97706', '6,200 + 1,800 bonus 💎', 4),
  ('dragon_crate', 'Dragon Hoard Chest', 'BEST VALUE', 18000, 13500, 4500, 99900, '/stickers/dragon.webp', '#16a34a', '13,500 + 4,500 bonus 💎', 5),
  ('titan_crate', 'Handover Titan Vault', 'VIP +43%', 50000, 35000, 15000, 249900, '/stickers/unicorn.webp', '#db2777', '35,000 + 15,000 bonus 💎', 6)
on conflict (id) do nothing;

-- Dynamic Avatar Frame Pricing Lookup (reads DB table first, falls back safely)
create or replace function public.avatar_frame_price(p_frame_id text)
returns integer
language plpgsql
stable
as $$
declare
  v_fid text := lower(trim(coalesce(p_frame_id, '')));
  v_db_price integer;
begin
  select price_diamonds into v_db_price
  from public.avatar_frame_catalog
  where id = v_fid and is_active = true
  limit 1;

  if v_db_price is not null then
    return v_db_price;
  end if;

  return case v_fid
    when 'prism_halo' then 6000
    when 'cyber_circuit' then 9000
    when 'lightning_surge' then 12000
    when 'solar_flare' then 15000
    when 'neon_glitch' then 18000
    when 'golden_laurel' then 25000
    when 'galaxy_vortex' then 32000
    when 'void_eclipse' then 40000
    when 'audio_equalizer' then 50000
    when 'dragon_inferno' then 75000
    else null
  end;
end;
$$;

-- Dynamic Room Sticker / Big Gift Spend RPC (reads live price from room_gift_catalog first)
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

  -- Check live Admin-managed gift catalog first
  select cost into v_cost
  from public.room_gift_catalog
  where id = v_sid and is_active = true
  limit 1;

  if v_cost is null then
    v_cost := case v_sid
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
      when 'super-sports-car' then 1500
      when 'gold-cyber-chopper' then 2200
      when 'golden-private-jet' then 2500
      when 'luxury-super-yacht' then 3000
      when 'diamond-castle' then 5000
      when 'celestial-phoenix' then 10000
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
      else least(100000, greatest(1, coalesce(p_cost, 10)))
    end;
  end if;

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

grant execute on function public.avatar_frame_price(text) to anon, authenticated;
grant execute on function public.spend_diamonds_for_room_sticker(text, uuid, text, integer, uuid) to anon, authenticated;
