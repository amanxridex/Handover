-- 041_33_svg_frames_catalog.sql
-- Retain only the 33 custom animated SVG frames, starting at 100,000 diamonds (1 lakh+)

delete from public.avatar_frame_catalog
where id in ('prism_halo', 'cyber_circuit', 'lightning_surge', 'solar_flare', 'neon_glitch', 'golden_laurel', 'galaxy_vortex', 'void_eclipse', 'audio_equalizer', 'dragon_inferno');

update public.profiles
set equipped_frame_id = null
where equipped_frame_id in ('prism_halo', 'cyber_circuit', 'lightning_surge', 'solar_flare', 'neon_glitch', 'golden_laurel', 'galaxy_vortex', 'void_eclipse', 'audio_equalizer', 'dragon_inferno');

insert into public.avatar_frame_catalog (
  id, name, tier, price_diamonds, tagline, colors, crest_sticker, is_active, sort_order
) values
  ('meridian', 'Meridian', 'RARE', 100000, 'Meridian animated SVG frame', '["#38bdf8","#818cf8","#e0f2fe"]'::jsonb, '', true, 10),
  ('regalia', 'Regalia', 'RARE', 125000, 'Regalia animated SVG frame', '["#fbbf24","#f59e0b","#fef08a"]'::jsonb, '', true, 20),
  ('seraph', 'Seraph', 'RARE', 150000, 'Seraph animated SVG frame', '["#f472b6","#c084fc","#fde047"]'::jsonb, '', true, 30),
  ('circuit', 'Circuit', 'RARE', 175000, 'Circuit animated SVG frame', '["#22d3ee","#3b82f6","#6366f1"]'::jsonb, '', true, 40),
  ('cosmos', 'Cosmos', 'RARE', 200000, 'Cosmos animated SVG frame', '["#fb7185","#f43f5e","#fde047"]'::jsonb, '', true, 50),
  ('crosshair', 'Crosshair', 'RARE', 225000, 'Crosshair animated SVG frame', '["#34d399","#10b981","#a7f3d0"]'::jsonb, '', true, 60),
  ('eclipse', 'Eclipse', 'RARE', 300000, 'Eclipse animated SVG frame', '["#a855f7","#ec4899","#38bdf8"]'::jsonb, '', true, 70),
  ('empress', 'Empress', 'EPIC', 325000, 'Empress animated SVG frame', '["#fb923c","#ef4444","#facc15"]'::jsonb, '', true, 80),
  ('equalizer', 'Equalizer', 'EPIC', 350000, 'Equalizer animated SVG frame', '["#38bdf8","#818cf8","#e0f2fe"]'::jsonb, '', true, 90),
  ('firebird', 'Firebird', 'EPIC', 375000, 'Firebird animated SVG frame', '["#fbbf24","#f59e0b","#fef08a"]'::jsonb, '', true, 100),
  ('glacier', 'Glacier', 'EPIC', 400000, 'Glacier animated SVG frame', '["#f472b6","#c084fc","#fde047"]'::jsonb, '', true, 110),
  ('imperial', 'Imperial', 'EPIC', 425000, 'Imperial animated SVG frame', '["#22d3ee","#3b82f6","#6366f1"]'::jsonb, '', true, 120),
  ('inferno', 'Inferno', 'EPIC', 500000, 'Inferno animated SVG frame', '["#fb7185","#f43f5e","#fde047"]'::jsonb, '', true, 130),
  ('leviathan', 'Leviathan', 'EPIC', 525000, 'Leviathan animated SVG frame', '["#34d399","#10b981","#a7f3d0"]'::jsonb, '', true, 140),
  ('marquise', 'Marquise', 'LEGENDARY', 550000, 'Marquise animated SVG frame', '["#a855f7","#ec4899","#38bdf8"]'::jsonb, '', true, 150),
  ('moonveil', 'Moonveil', 'LEGENDARY', 575000, 'Moonveil animated SVG frame', '["#fb923c","#ef4444","#facc15"]'::jsonb, '', true, 160),
  ('nightfall', 'Nightfall', 'LEGENDARY', 600000, 'Nightfall animated SVG frame', '["#38bdf8","#818cf8","#e0f2fe"]'::jsonb, '', true, 170),
  ('orchid', 'Orchid', 'LEGENDARY', 625000, 'Orchid animated SVG frame', '["#fbbf24","#f59e0b","#fef08a"]'::jsonb, '', true, 180),
  ('paladin', 'Paladin', 'LEGENDARY', 700000, 'Paladin animated SVG frame', '["#f472b6","#c084fc","#fde047"]'::jsonb, '', true, 190),
  ('polaris', 'Polaris', 'LEGENDARY', 725000, 'Polaris animated SVG frame', '["#22d3ee","#3b82f6","#6366f1"]'::jsonb, '', true, 200),
  ('prism', 'Prism', 'MYTHIC', 750000, 'Prism animated SVG frame', '["#fb7185","#f43f5e","#fde047"]'::jsonb, '', true, 210),
  ('pulse', 'Pulse', 'MYTHIC', 775000, 'Pulse animated SVG frame', '["#34d399","#10b981","#a7f3d0"]'::jsonb, '', true, 220),
  ('rosette', 'Rosette', 'MYTHIC', 800000, 'Rosette animated SVG frame', '["#a855f7","#ec4899","#38bdf8"]'::jsonb, '', true, 230),
  ('sakura', 'Sakura', 'MYTHIC', 825000, 'Sakura animated SVG frame', '["#fb923c","#ef4444","#facc15"]'::jsonb, '', true, 240),
  ('sandstorm', 'Sandstorm', 'MYTHIC', 900000, 'Sandstorm animated SVG frame', '["#38bdf8","#818cf8","#e0f2fe"]'::jsonb, '', true, 250),
  ('solstice', 'Solstice', 'MYTHIC', 925000, 'Solstice animated SVG frame', '["#fbbf24","#f59e0b","#fef08a"]'::jsonb, '', true, 260),
  ('sovereign', 'Sovereign', 'MYTHIC', 950000, 'Sovereign animated SVG frame', '["#f472b6","#c084fc","#fde047"]'::jsonb, '', true, 270),
  ('sylph', 'Sylph', 'GRANDMASTER', 975000, 'Sylph animated SVG frame', '["#22d3ee","#3b82f6","#6366f1"]'::jsonb, '', true, 280),
  ('thunder', 'Thunder', 'GRANDMASTER', 1000000, 'Thunder animated SVG frame', '["#fb7185","#f43f5e","#fde047"]'::jsonb, '', true, 290),
  ('tidal_lotus', 'Tidal Lotus', 'GRANDMASTER', 1025000, 'Tidal Lotus animated SVG frame', '["#34d399","#10b981","#a7f3d0"]'::jsonb, '', true, 300),
  ('valkyrie', 'Valkyrie', 'GRANDMASTER', 1100000, 'Valkyrie animated SVG frame', '["#a855f7","#ec4899","#38bdf8"]'::jsonb, '', true, 310),
  ('whirlpool', 'Whirlpool', 'GRANDMASTER', 1125000, 'Whirlpool animated SVG frame', '["#fb923c","#ef4444","#facc15"]'::jsonb, '', true, 320),
  ('wildvine', 'Wildvine', 'GRANDMASTER', 1150000, 'Wildvine animated SVG frame', '["#38bdf8","#818cf8","#e0f2fe"]'::jsonb, '', true, 330)
on conflict (id) do update set
  name = excluded.name,
  tier = excluded.tier,
  price_diamonds = excluded.price_diamonds,
  tagline = excluded.tagline,
  colors = excluded.colors,
  is_active = true,
  sort_order = excluded.sort_order,
  updated_at = now();
