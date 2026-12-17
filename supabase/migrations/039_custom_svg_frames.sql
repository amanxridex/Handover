-- 039_custom_svg_frames.sql
-- Add Meridian, Regalia, and Seraph animated SVG avatar frames

insert into public.avatar_frame_catalog (
  id, name, tier, price_diamonds, tagline, colors, crest_sticker, is_active, sort_order
) values
  ('meridian', 'Meridian', 'MYTHIC', 60000, 'Celestial Meridian animated SVG frame', '["#38bdf8","#818cf8","#e0f2fe"]'::jsonb, '', true, 5),
  ('regalia', 'Regalia', 'LEGENDARY', 75000, 'Royal Regalia animated SVG frame', '["#fbbf24","#f59e0b","#fef08a"]'::jsonb, '', true, 6),
  ('seraph', 'Seraph', 'MYTHIC', 90000, 'Radiant Seraph animated SVG frame', '["#f472b6","#c084fc","#fde047"]'::jsonb, '', true, 7)
on conflict (id) do update set
  name = excluded.name,
  tier = excluded.tier,
  price_diamonds = excluded.price_diamonds,
  tagline = excluded.tagline,
  colors = excluded.colors,
  is_active = true,
  sort_order = excluded.sort_order,
  updated_at = now();
